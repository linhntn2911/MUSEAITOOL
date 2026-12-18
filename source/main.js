"use strict";

const { app, BrowserWindow, ipcMain, shell, dialog } = require("electron");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("node:zlib");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { MuseController } = require("./muse");
const { StateStore } = require("./core/state-store");
const { TikTokController } = require("./tiktok/controller");
const { logger } = require("./core/redacted-log");
const { probeMedia } = require("./services/media-probe");
const { mixAudio } = require("./services/audio-mixer");
const { cleanupExpiredMedia } = require("./services/media-cleanup");
const { SecretStore } = require("./services/secret-store");
const { generateContentForJob } = require("./services/content-generator");
const { matchProduct, lockProduct } = require("./tiktok/product-matcher");
const { StudioAdapter } = require("./tiktok/studio-adapter");
const { rankShowcaseProducts, matchShowcaseWithMuse } = require("./services/product-vision-matcher");
const { AccountManager } = require("./tiktok/account-manager");
const { ReconciliationManager } = require("./tiktok/reconciliation");
const { ensureDatedFolder } = require("./core/date-folders");
const { generateAdScript } = require("./services/ad-script-generator");

let win;
let running = false;
let paused = false;
let stopRequested = false;
let currentJobId = null;
const activeJobIds = new Set();
const cancelledJobs = new Set();
const rootDir = process.env.MUSE_AUTOMATION_HOME || (app.isPackaged ? path.dirname(process.execPath) : path.join(app.getPath("userData"), "MuseAutomation"));
const dataDir = path.join(rootDir, "data");
const downloadDir = path.join(dataDir, "downloads");
const stateFile = path.join(dataDir, "state.json");
const secretsFile = path.join(dataDir, "secrets.enc.json");
const recoveredResultsFile = path.join(dataDir, "recovered-results.json");
const productLinksArchiveFile = path.join(dataDir, "tong-hop-link-sp.csv");
fs.mkdirSync(downloadDir, { recursive: true });

function parseCsvLine(line) {
  const cells = [];
  let cur = "", inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
      else inQuotes = !inQuotes;
    } else if (ch === "," && !inQuotes) {
      cells.push(cur); cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

function csvCell(val) {
  const s = String(val || "").replace(/\r?\n/g, " ").trim();
  return `"${s.replace(/"/g, '""')}"`;
}

function shortenProductTitle(rawTitle = "") {
  let s = String(rawTitle || "").replace(/\r?\n/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return "";
  s = s.replace(/\[[^\]]{1,30}\]/g, " ").replace(/\([^)]{1,30}\)/g, " ").replace(/\s+/g, " ").trim();
  const firstClause = s.split(/\s*[|｜/]\s*|\s+-\s+/)[0]?.trim() || s;
  if (firstClause.length >= 12) s = firstClause;
  if (s.length <= 55) return s;
  const cut = s.slice(0, 55);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > 25 ? cut.slice(0, lastSpace) : cut).trim();
}

function extractUrlsFromInput(input) {
  const arr = Array.isArray(input) ? input : String(input || "").split(/\r?\n/);
  const found = [];
  for (const item of arr) {
    const matches = String(item || "").match(/https?:\/\/[^\s"'<>]+/gi);
    if (matches) found.push(...matches);
  }
  return [...new Set(found)];
}

function upsertProductLinksArchive(entries = []) {
  const rows = [];
  const byLink = new Map();
  if (fs.existsSync(productLinksArchiveFile)) {
    const raw = fs.readFileSync(productLinksArchiveFile, "utf8").replace(/^\uFEFF/, "");
    const lines = raw.split(/\r?\n/).filter(l => l.trim());
    for (let i = 0; i < lines.length; i++) {
      const cols = parseCsvLine(lines[i]);
      const link = String(cols[0] || "").trim();
      const title = shortenProductTitle(cols[1] || "");
      if (i === 0 && /^link$/i.test(link)) continue;
      if (!/^https?:\/\//i.test(link)) continue;
      const item = { link, title };
      byLink.set(link, item);
      rows.push(item);
    }
  }
  let changed = false;
  for (const entry of entries) {
    const link = String(entry?.link || entry || "").trim();
    const title = shortenProductTitle(entry?.title || entry?.productInfo?.title || "");
    if (!/^https?:\/\//i.test(link)) continue;
    const existing = byLink.get(link);
    if (existing) {
      if (title && existing.title !== title) {
        existing.title = title;
        changed = true;
      }
    } else {
      const item = { link, title };
      byLink.set(link, item);
      rows.push(item);
      changed = true;
    }
  }
  if (changed || !fs.existsSync(productLinksArchiveFile)) {
    const lines = ["Link,Tên sản phẩm", ...rows.map(r => `${csvCell(r.link)},${csvCell(r.title)}`)];
    try {
      fs.writeFileSync(productLinksArchiveFile, "\uFEFF" + lines.join("\r\n") + "\r\n", "utf8");
    } catch (err) {
      if (err && (err.code === "EBUSY" || err.code === "EPERM")) {
        return { filePath: productLinksArchiveFile, count: rows.length, locked: true, error: "File tong-hop-link-sp.csv đang mở trong Excel/WPS; hãy đóng file đó rồi bấm lại để cập nhật." };
      }
      throw err;
    }
  }
  return { filePath: productLinksArchiveFile, count: rows.length };
}

// Product-link import helpers. They intentionally keep the image workflow intact:
// a resolved link is downloaded to the dated media folder and then returned as
// an ordinary product image, so the existing prompt/queue pipeline is reused.
function zipEntries(buffer) {
  const eocd = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error("File Excel không hợp lệ");
  const count = buffer.readUInt16LE(eocd + 10), cdSize = buffer.readUInt32LE(eocd + 12), cdOffset = buffer.readUInt32LE(eocd + 16);
  const out = new Map(); let p = cdOffset;
  for (let i = 0; i < count && p < cdOffset + cdSize; i++) {
    if (buffer.readUInt32LE(p) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(p + 10), compressed = buffer.readUInt32LE(p + 20), nameLen = buffer.readUInt16LE(p + 28), extraLen = buffer.readUInt16LE(p + 30), commentLen = buffer.readUInt16LE(p + 32), localOffset = buffer.readUInt32LE(p + 42);
    const name = buffer.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    const lp = localOffset, localNameLen = buffer.readUInt16LE(lp + 26), localExtraLen = buffer.readUInt16LE(lp + 28);
    const raw = buffer.subarray(lp + 30 + localNameLen + localExtraLen, lp + 30 + localNameLen + localExtraLen + compressed);
    out.set(name, method === 8 ? zlib.inflateRawSync(raw) : raw);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
function xmlText(xml, tag) { const m = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, "i").exec(xml); return m ? m[1].replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">") : ""; }
function parseXlsxRows(filePath) {
  const entries = zipEntries(fs.readFileSync(filePath));
  const sharedXml = entries.get("xl/sharedStrings.xml")?.toString("utf8") || "";
  const shared = [...sharedXml.matchAll(/<si[^>]*>([\s\S]*?)<\/si>/gi)].map(m => [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/gi)].map(x => x[1]).join("").replace(/&amp;/g, "&"));
  const sheet = [...entries.keys()].find(k => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k));
  if (!sheet) throw new Error("Không tìm thấy sheet trong file Excel");
  const xml = entries.get(sheet).toString("utf8"), rows = [];
  for (const row of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/gi)) {
    const vals = [];
    for (const cell of row[1].matchAll(/<c([^>]*)>([\s\S]*?)<\/c>/gi)) {
      const attrs = cell[1], value = xmlText(cell[2], "v"), inline = xmlText(cell[2], "t");
      vals.push(/t=["']s["']/i.test(attrs) ? (shared[Number(value)] || "") : inline || value);
    }
    if (vals.length) rows.push(vals);
  }
  return rows;
}
function parseLinkFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".xlsx") {
    const rows = parseXlsxRows(filePath); const header = (rows.shift() || []).map(x => String(x).trim().toLowerCase());
    const linkIndex = Math.max(0, header.findIndex(x => /link|url|đường dẫn/.test(x)));
    return rows.map(r => String(r[linkIndex] || "").trim()).filter(x => /^https?:\/\//i.test(x));
  }
  return fs.readFileSync(filePath, "utf8").split(/\r?\n/).map(line => line.split(/[\t,;]/)[0].replace(/^['"]|['"]$/g, "").trim()).filter(x => /^https?:\/\//i.test(x));
}
function crc32(buf) { let c = 0xffffffff; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return (c ^ 0xffffffff) >>> 0; }
function makeZip(entries) {
  const local = [], central = []; let offset = 0;
  for (const [name, content] of Object.entries(entries)) { const n = Buffer.from(name), data = Buffer.from(content), crc = crc32(data); const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0, 6); h.writeUInt16LE(0, 8); h.writeUInt32LE(crc, 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26); h.writeUInt16LE(0, 28); local.push(h, n, data); const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0, 8); c.writeUInt16LE(0, 10); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42); central.push(c, n); offset += h.length + n.length + data.length; }
  const cd = Buffer.concat(central), body = Buffer.concat(local), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(entries).length, 8); e.writeUInt16LE(Object.keys(entries).length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(body.length, 16); return Buffer.concat([body, cd, e]);
}
function createProductLinksTemplate(filePath) {
  const files = {
    "[Content_Types].xml": "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/><Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/></Types>",
    "_rels/.rels": "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>",
    "xl/workbook.xml": "<?xml version=\"1.0\" encoding=\"UTF-8\"?><workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets><sheet name=\"Links\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>",
    "xl/_rels/workbook.xml.rels": "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/></Relationships>",
    "xl/worksheets/sheet1.xml": "<?xml version=\"1.0\" encoding=\"UTF-8\"?><worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><sheetData><row r=\"1\"><c r=\"A1\" t=\"inlineStr\"><is><t>Link sản phẩm</t></is></c></row><row r=\"2\"><c r=\"A2\" t=\"inlineStr\"><is><t>Dán link TikTok Shop tại đây</t></is></c></row></sheetData></worksheet>"
  }; fs.writeFileSync(filePath, makeZip(files));
}
function safeName(s) { return String(s || "product").replace(/[^a-z0-9\-_]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "product"; }
function pickCleanProductImagesFromHtml(html, ogImage) {
  const candidates = [];
  const seen = new Set();
  const add = (u) => {
    if (!u || seen.has(u)) return;
    seen.add(u);
    candidates.push(u);
  };
  const urlMatches = html.match(/https?:\\?\/\\?\/[^"'\s\\<>]+?\.(?:jpg|jpeg|png|webp)(?:[^"'\s\\<>]*)/gi) || [];
  const scored = [];
  for (const raw of urlMatches) {
    const clean = raw.replace(/\\\//g, "/").replace(/\\u002F/gi, "/");
    if (/avatar|icon|logo|badge|tag|watermark|share|poster|favicon|sprite/i.test(clean)) continue;
    if (!/ibyteimg\.com|tiktokcdn|alicdn|shopee|lazcdn|cloudfront/i.test(clean)) continue;
    let score = 10;
    if (/origin|noop/i.test(clean)) score += 100;
    const sizeMatch = clean.match(/(?:resize|shrink)[^:]*:(\d+):(\d+)/i);
    if (sizeMatch) {
      const dim = Math.max(Number(sizeMatch[1]) || 0, Number(sizeMatch[2]) || 0);
      if (dim >= 800) score += 80;
      else if (dim >= 500) score += 40;
      else if (dim > 0 && dim <= 350) score -= 50;
    } else if (/800|1000|1200/i.test(clean)) {
      score += 70;
    }
    scored.push({ url: clean, score });
  }
  scored.sort((a, b) => b.score - a.score);
  for (const item of scored.slice(0, 4)) add(item.url);
  if (ogImage) add(ogImage);
  return candidates;
}

async function resolveProductLink(link, index) {
  const response = await fetch(link, { headers: { "user-agent": "Mozilla/5.0" }, redirect: "follow" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const html = await response.text();
  const title = (html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i)?.[1] || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || `product-${index + 1}`).trim();
  const description = (html.match(/<meta[^>]+(?:property|name)=["'](?:og:description|description)["'][^>]+content=["']([^"']*)/i)?.[1] || html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["'](?:og:description|description)["']/i)?.[1] || "").trim();
  const ogImage = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)/i)?.[1] || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i)?.[1];
  const candidateUrls = pickCleanProductImagesFromHtml(html, ogImage);
  if (!candidateUrls.length) throw new Error("Trang sản phẩm không có ảnh og:image");

  let bestImg = null;
  for (const rawImg of candidateUrls.slice(0, 4)) {
    try {
      const imageUrl = new URL(rawImg, response.url).href;
      const imgResponse = await fetch(imageUrl, { headers: { "user-agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(12000) });
      if (!imgResponse.ok) continue;
      const buf = Buffer.from(await imgResponse.arrayBuffer());
      const type = imgResponse.headers.get("content-type") || "image/jpeg";
      if (!bestImg || buf.length > bestImg.buf.length) {
        bestImg = { buf, type };
      }
      if (buf.length >= 45 * 1024) break;
    } catch (_) { }
  }
  if (!bestImg) throw new Error("Không tải được ảnh sản phẩm chất lượng cao từ link");
  const ext = /png/i.test(bestImg.type) ? ".png" : /webp/i.test(bestImg.type) ? ".webp" : ".jpg";
  const linkTempDir = path.join(os.tmpdir(), "muse-link-images");
  fs.mkdirSync(linkTempDir, { recursive: true });
  const filePath = path.join(linkTempDir, `link-${Date.now()}-${index + 1}-${safeName(title)}${ext}`);
  fs.writeFileSync(filePath, bestImg.buf);
  const productId = link.match(/(?:product|item|id)[=\/:-]?(\d{8,24})/i)?.[1] || html.match(/(?:product_id|item_id|productId)["'\s:=]+(\d{8,24})/i)?.[1] || "";
  return { link, imagePath: filePath, title, description, productId, productInfo: { title, description, sourceLink: link } };
}

const secretStore = new SecretStore(secretsFile);
const execFileAsync = promisify(execFile);
const stateStore = new StateStore(stateFile);
const accountManager = new AccountManager({ stateStore, dataDir });
const state = stateStore.load();
// Keep the original video sound enabled by default for newly created TikTok jobs.
// Users can still turn it off per row with the audio checkbox.
if (state.tiktok?.settings?.defaultAudio && !state.tiktok.settings.defaultAudio.originalAudioDefaultApplied) {
  state.tiktok.settings.defaultAudio.originalVolume = 100;
  state.tiktok.settings.defaultAudio.addRecommendedMusic = false;
  state.tiktok.settings.defaultAudio.originalAudioDefaultApplied = true;
  stateStore.saveAtomic();
}
if (state.tiktok?.settings?.defaultAudio && !state.tiktok.settings.defaultAudio.recommendedMusicDefaultApplied) {
  state.tiktok.settings.defaultAudio.addRecommendedMusic = false;
  state.tiktok.settings.defaultAudio.recommendedMusicDefaultApplied = true;
  stateStore.saveAtomic();
}
// Caption là tác vụ nhẹ, ưu tiên model Flash-Lite thông lượng cao. Bản cũ dùng
// 3.8 Flash thường trả 503 vào giờ cao điểm.
if (state.tiktok?.settings?.geminiModel === "gemini-3.8-flash") {
  state.tiktok.settings.geminiModel = "gemini-3.5-flash-lite";
  stateStore.saveAtomic();
}

// Initialize TikTok controller and reconciliation manager
const tiktokController = new TikTokController({ stateStore, accountManager });
const reconciliationManager = new ReconciliationManager({ stateStore, accountManager });

// Startup recovery for in-flight submitting/uploading TikTok jobs (FR-033)
tiktokController.recoverPendingJobsOnStartup();

// Recover uncompleted jobs after restart
try {
  if (fs.existsSync(recoveredResultsFile)) {
    const recovered = JSON.parse(fs.readFileSync(recoveredResultsFile, "utf8"));
    for (const job of state.queue) {
      const videoPath = recovered[job.id];
      if (videoPath && fs.existsSync(videoPath)) {
        job.status = "completed";
        job.progress = 100;
        job.detail = "Hoàn tất và đã khôi phục video Muse về máy";
        job.error = "";
        job.result = { videoPath, generatedPrompt: job.generatedPrompt || "" };
      }
    }
    fs.unlinkSync(recoveredResultsFile);
  }
} catch { }

if (Number(state.config?.port) >= 9222 && Number(state.config?.port) <= 9235) state.config.port = 19324;
if (state.config) {
  // Respect the user's configured parallelism; do not impose an artificial
  // four-window limit. Renderer updates are throttled separately.
  state.config.concurrency = Math.max(1, Math.min(20, Number(state.config.concurrency) || 20));
  state.config.parallelConfigured = true;
}
state.control = { running: false, paused: false, currentJobId: null };
for (const job of state.queue || []) {
  if (!job.mode) {
    const promptText = String(job.prompt || "").toLowerCase();
    job.mode = promptText.includes("pet_accessory_mode") || promptText.includes("thú cưng") || promptText.includes("phụ kiện chó") || promptText.includes("phụ kiện mèo") ? "pet"
      : promptText.includes("fashion_try_on_mode") || promptText.includes("thời trang") || promptText.includes("trang phục") ? "fashion"
        : promptText.includes("mica") || promptText.includes("acrylic") || promptText.includes("gia dụng") ? "household"
          : "store";
  }
  if (job.status === "running") { job.status = "pending"; job.progress = 0; job.detail = "Đã khôi phục sau khi mở lại — chờ Play"; }
  if (job.status === "completed" && job.result?.videoPath && !fs.existsSync(job.result.videoPath)) {
    job.status = "error";
    job.progress = 0;
    job.detail = "File video lần trước không tồn tại — hãy chạy lại luồng";
    job.error = "Không tìm thấy MP4 đã tải; kết quả cũ không được tính là hoàn tất";
    job.result = null;
  }
}

function saveState() {
  stateStore.saveAtomic();
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

function broadcast() {
  if (win && !win.isDestroyed()) {
    win.webContents.send("state", state);
    if (state.tiktok) {
      win.webContents.send("tiktok:state", state.tiktok);
    }
  }
}

// Progress callbacks can arrive many times per second while several Muse
// tabs are rendering. Sending the complete queue (and serializing it to disk)
// for every callback makes Electron's renderer visibly freeze. Coalesce these
// updates into a small, bounded batch so buttons and scrolling remain usable.
let broadcastTimer = null;
let persistTimer = null;
function scheduleStateSync() {
  if (!broadcastTimer) broadcastTimer = setTimeout(() => { broadcastTimer = null; broadcast(); }, 180);
  if (!persistTimer) persistTimer = setTimeout(() => { persistTimer = null; saveState(); }, 700);
}

function syncControl() {
  const ids = [...activeJobIds];
  currentJobId = ids[0] || null;
  state.control = { running, paused, currentJobId, currentJobIds: ids };
  saveState();
  broadcast();
}

function log(message) {
  const line = `${new Date().toLocaleTimeString("vi-VN")}  ${message}`;
  state.logs.push(line);
  state.logs = state.logs.slice(-500);
  saveState();
  if (win && !win.isDestroyed()) win.webContents.send("log", line);
}

const muse = new MuseController({ dataDir, downloadDir, port: state.config?.port || 19324, profileName: state.config?.museAccount || "default", log });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isActiveMuseAccountLimited() {
  const activeAcc = (state.config.museAccounts || []).find(a => a.id === (state.config.museAccount || "default"));
  if (!activeAcc || !activeAcc.limited) return false;
  if (activeAcc.limitedAt && (Date.now() - Date.parse(activeAcc.limitedAt)) >= 7 * 24 * 60 * 60 * 1000) {
    activeAcc.limited = false;
    delete activeAcc.limitedAt;
    return false;
  }
  return true;
}

function markMuseAccountLimitedAndFailRemaining(excludeJobId = "") {
  if (!Array.isArray(state.config.museAccounts)) state.config.museAccounts = [{ id: "default", label: "Muse chính" }];
  const activeAcc = state.config.museAccounts.find(a => a.id === (state.config.museAccount || "default"));
  if (activeAcc) {
    activeAcc.limited = true;
    activeAcc.limitedAt = new Date().toISOString();
  }
  for (const qJob of state.queue) {
    if (qJob.id !== excludeJobId && qJob.status === "pending") {
      qJob.status = "error";
      qJob.error = "Tài khoản Muse đã chạm limit; không tạo tiếp.";
      qJob.detail = "Dừng do tài khoản đã limit";
      qJob.updatedAt = Date.now();
    }
  }
  stopRequested = true;
}

async function processJob(job) {
  while (paused && !stopRequested) await sleep(250);
  if (stopRequested) return;
  if (isActiveMuseAccountLimited()) {
    job.status = "error";
    job.error = "Tài khoản Muse đã chạm limit; không tạo tiếp.";
    job.detail = "Dừng do tài khoản đã limit";
    job.updatedAt = Date.now();
    saveState(); broadcast();
    return;
  }
  activeJobIds.add(job.id); syncControl();
  job.status = "running"; job.error = ""; job.updatedAt = Date.now(); saveState(); broadcast();
  try {
    const productFacts = job.productInfo ? `\n\n[THÔNG TIN SẢN PHẨM TỪ LINK — BẮT BUỘC GIỮ ĐÚNG]\nTên: ${job.productInfo.title || ""}\nMô tả/công dụng: ${job.productInfo.description || ""}\nChỉ thể hiện/nói đúng các dữ kiện này và những gì nhìn thấy rõ trong ảnh; không bịa công dụng hay thông số.` : "";
    const universalProductLock = `\n\n[ABSOLUTE PRODUCT IDENTITY LOCK — HIGHEST PRIORITY]\nẢNH SẢN PHẨM ĐÍNH KÈM LÀ GROUND TRUTH BẤT BIẾN. Dùng đúng chính asset/pixel của ảnh tham chiếu trong TỪNG CẢNH và TỪNG CLIP, đặc biệt clip 2; không vẽ lại, không tái thiết kế 3D, không thay bằng sản phẩm tương tự. Giữ nguyên tuyệt đối silhouette, chiều rộng/chiều cao và tỷ lệ hộp/thân/nắp, logo, thương hiệu, chữ, font, vị trí nhãn, màu, chất liệu, họa tiết, nắp, tay cầm và mọi dấu hiệu nhìn thấy. Không làm sản phẩm cao hơn, dài hơn, mảnh hơn, phình hơn, đổi SKU/biến thể, đổi hướng nhãn hoặc thêm chi tiết. Nếu cần chuyển động, chỉ chuyển camera, ánh sáng, nền hoặc bàn tay; sản phẩm phải cứng, không biến dạng, không morph, không blur và luôn quay đúng mặt sản phẩm. Các clip nối tiếp phải dùng CÙNG MỘT sản phẩm từ CÙNG ẢNH GỐC, giữ kích thước tương đối và ánh sáng nhất quán. Trước khi chấp nhận clip, tự so sánh với ảnh gốc; nếu sai bất kỳ chi tiết logo, chữ, nhãn, màu, hình dáng hoặc tỷ lệ nào thì REJECT và tạo lại, không trả clip sai.`;
    const generationJob = { ...job, prompt: `${job.prompt || ""}${productFacts}${universalProductLock}` };
    const result = await muse.produceVideo(generationJob, (progress, detail) => {
      job.progress = progress; job.detail = detail; job.updatedAt = Date.now(); scheduleStateSync();
    }, { waitIfPaused: async () => { while (paused && !stopRequested && !cancelledJobs.has(job.id)) await sleep(250); }, isCancelled: () => stopRequested || cancelledJobs.has(job.id) });
    if (result?.videoPath && fs.existsSync(result.videoPath)) {
      const factoryReviewJob = /công\s*xưởng\s*review|factory_review|người dẫn giới thiệu sản phẩm tại xưởng/i.test(String(job.prompt || ""));
      if (factoryReviewJob) {
        const mediaInfo = await probeMedia(result.videoPath);
        if (!mediaInfo.hasAudio) {
          try { fs.unlinkSync(result.videoPath); } catch (_) { }
          throw new Error("Video Công Xưởng Review không có track lời thoại/âm thanh; đã loại kết quả để tạo lại.");
        }
      }
      result.sha256 = sha256File(result.videoPath);
      const duplicate = state.queue.find(other => {
        if (other.id === job.id || !other.result?.videoPath || !fs.existsSync(other.result.videoPath)) return false;
        const priorHash = other.result.sha256 || (() => { try { return sha256File(other.result.videoPath); } catch (_) { return ""; } })();
        if (priorHash) other.result.sha256 = priorHash;
        return priorHash === result.sha256;
      });
      if (duplicate) {
        try { fs.unlinkSync(result.videoPath); } catch (_) { }
        throw new Error(`Muse trả lại video trùng với luồng #${duplicate.id}; đã bỏ kết quả để không lưu lặp.`);
      }
    }
    job.status = "completed"; job.result = result;
    if (result?.shortVideoNote) {
      job.detail = `Hoàn tất ${result.shortVideoNote}`;
    }
    const activeAcc = (state.config.museAccounts || []).find(a => a.id === (state.config.museAccount || "default"));
    if (result?.accountLimited) {
      markMuseAccountLimitedAndFailRemaining(job.id);
    } else if (activeAcc && activeAcc.limited) {
      activeAcc.limited = false; delete activeAcc.limitedAt;
    }

    // Auto-push completed video to TikTok queue if enabled (FR-001, FR-002)
    if (state.tiktok?.settings?.autoPushCompleted && result?.videoPath) {
      try {
        const ttOutcome = await tiktokController.addMuseResults([{
          id: job.id,
          videoPath: result.videoPath,
          productImagePath: job.productImage,
          prompt: job.prompt || result.generatedPrompt,
          productInfo: job.productInfo || null,
          channel: job.channel || "bubu",
          channelLabel: job.channelLabel || ""
        }]);
        if (state.tiktok?.settings?.autoGenerateContent && ttOutcome.added?.length) {
          await generateTikTokContent(ttOutcome.added.map(item => item.id), { tone: state.tiktok.settings.defaultTone });
        }
        broadcast();
      } catch (ttErr) {
        log(`Lỗi tự động chuyển sang TikTok: ${ttErr.message}`);
      }
    }
  } catch (error) {
    if (cancelledJobs.has(job.id)) { state.queue = state.queue.filter((item) => item.id !== job.id); cancelledJobs.delete(job.id); log(`Đã dừng và xóa luồng #${job.id}`); }
    else if (stopRequested || error.code === "MUSE_STOPPED") { job.status = "pending"; job.detail = "Đã dừng — có thể bấm Play để chạy lại"; job.error = ""; }
    else {
      job.status = "error"; job.error = error.message; log(`Lỗi #${job.id}: ${error.message}`);
      if (/hết lượt|hết credit|hạn mức|giới hạn|out of (?:video )?credits|video (?:generation )?limit|video quota/i.test(error.message || "")) {
        markMuseAccountLimitedAndFailRemaining(job.id);
      }
    }
  } finally {
    job.updatedAt = Date.now(); activeJobIds.delete(job.id); saveState(); syncControl();
  }
}

async function runQueue() {
  if (running) return { ok: false, error: "Hàng đợi đang chạy" };
  running = true; paused = false; stopRequested = false; syncControl();
  try {
    // Keep the queue live while jobs are running. Jobs added after Play must be
    // claimed by the same run instead of being stranded until the next Play.
    const attempted = new Set();
    const inFlight = new Set();
    let idleChecks = 0;
    let launchedCount = 0;
    while (!stopRequested) {
      const limit = Math.max(1, Math.min(20, Number(state.config.concurrency) || 20));
      const available = Math.max(0, limit - inFlight.size);
      const waiting = state.queue.filter((job) =>
        ["pending", "error"].includes(job.status) &&
        !attempted.has(job.id) &&
        !activeJobIds.has(job.id)
      );

      for (const job of waiting.slice(0, available)) {
        // Initial capacity is filled immediately, matching the original tool's
        // multi-window launch. delaySeconds only spaces replacement jobs after
        // the first full batch, not every tab in the initial batch.
        const spacing = Math.max(0, Number(state.config.delaySeconds) || 0) * 1000;
        if (launchedCount >= limit && spacing) await sleep(spacing);
        attempted.add(job.id);
        let task;
        task = processJob(job).finally(() => inFlight.delete(task));
        inFlight.add(task);
        launchedCount += 1;
      }

      const stillWaiting = state.queue.some((job) =>
        ["pending", "error"].includes(job.status) && !attempted.has(job.id)
      );
      if (!inFlight.size && !stillWaiting) {
        idleChecks += 1;
        if (idleChecks >= 4) break;
      } else {
        idleChecks = 0;
      }
      await Promise.race([sleep(500), ...inFlight]);
    }
    await Promise.allSettled([...inFlight]);
    return { ok: true };
  } finally { running = false; paused = false; stopRequested = false; activeJobIds.clear(); currentJobId = null; syncControl(); }
}

function startQueue() {
  if (running) return { ok: false, error: "Hàng đợi đang chạy" };
  if (!state.queue.some((job) => ["pending", "error"].includes(job.status))) return { ok: false, error: "Chưa có luồng Chờ chạy/Bị lỗi" };
  void runQueue().catch((error) => log(`Engine dừng: ${error.message}`));
  return { ok: true };
}

function createWindow() {
  const smoke = process.argv.includes("--smoke-test");
  win = new BrowserWindow({
    width: 1450, height: 900, minWidth: 1050, minHeight: 680,
    title: "Muse Automation & TikTok Publishing",
    backgroundColor: "#fff5d7", show: !smoke,
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false }
  });
  win.loadFile(path.join(__dirname, "index.html"));
  if (smoke) win.webContents.once("did-finish-load", async () => {
    try {
      const check = await win.webContents.executeJavaScript(`({
        title: document.title,
        hasPrompt: !!document.querySelector('#prompt'),
        hasProducts: !!document.querySelector('#chooseProducts'),
        hasRun: !!document.querySelector('#run'),
        hasQueue: !!document.querySelector('#queue'),
        hasTikTokTab: !!document.querySelector('#tabTikTok'),
        hasScriptTab: !!document.querySelector('#tabScripts'),
        hasScriptCreate: !!document.querySelector('#adCreateVideos'),
        hasVideoChannel: !!document.querySelector('#videoChannel'),
        hasAdVideoChannel: !!document.querySelector('#adVideoChannel')
      })`);
      console.log(JSON.stringify({ smoke: "ok", ...check }));
      app.exit(check.hasPrompt && check.hasProducts && check.hasRun && check.hasQueue && check.hasTikTokTab && check.hasScriptTab && check.hasScriptCreate && check.hasVideoChannel && check.hasAdVideoChannel ? 0 : 2);
    } catch (error) { console.error(error); app.exit(3); }
  });
}

// Muse IPCs
const MUSE_LIMIT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
function refreshExpiredMuseLimits() {
  const accounts = state.config?.museAccounts;
  if (!Array.isArray(accounts)) return false;
  const now = Date.now();
  let changed = false;
  for (const acc of accounts) {
    if (!acc?.limited || !acc.limitedAt) continue;
    const limitedAtMs = Date.parse(acc.limitedAt);
    if (Number.isFinite(limitedAtMs) && (now - limitedAtMs) >= MUSE_LIMIT_TTL_MS) {
      acc.limited = false;
      delete acc.limitedAt;
      changed = true;
    }
  }
  if (changed) { saveState(); broadcast(); }
  return changed;
}
refreshExpiredMuseLimits();
setInterval(() => { refreshExpiredMuseLimits(); }, 15 * 60 * 1000).unref();
ipcMain.handle("state:get", () => { refreshExpiredMuseLimits(); return state; });
ipcMain.handle("files:products", async () => {
  const result = await dialog.showOpenDialog(win, { title: "Chọn nhiều ảnh sản phẩm — mỗi ảnh là một luồng", properties: ["openFile", "multiSelections"], filters: [{ name: "Ảnh sản phẩm", extensions: ["png", "jpg", "jpeg", "webp"] }] });
  return result.canceled ? [] : result.filePaths;
});
ipcMain.handle("files:product-links-excel", async () => {
  const result = await dialog.showOpenDialog(win, { title: "Tải Excel/CSV chứa link sản phẩm", properties: ["openFile"], filters: [{ name: "Excel hoặc CSV", extensions: ["xlsx", "csv", "tsv", "txt"] }] });
  if (result.canceled || !result.filePaths[0]) return { ok: false, cancelled: true, links: [] };
  try { return { ok: true, links: parseLinkFile(result.filePaths[0]), filePath: result.filePaths[0] }; }
  catch (error) { return { ok: false, error: `Không đọc được file: ${error.message}`, links: [] }; }
});
ipcMain.handle("files:product-links-template", async () => {
  const result = await dialog.showSaveDialog(win, { title: "Lưu mẫu link sản phẩm", defaultPath: path.join(app.getPath("downloads"), "mau-link-san-pham.xlsx"), filters: [{ name: "Excel", extensions: ["xlsx"] }] });
  if (result.canceled || !result.filePath) return { ok: false, cancelled: true };
  try { createProductLinksTemplate(result.filePath); return { ok: true, filePath: result.filePath }; } catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle("files:product-links", async (_e, { links } = {}) => {
  const list = [...new Set((Array.isArray(links) ? links : String(links || "").split(/\r?\n/)).map(x => String(x).trim()).filter(x => /^https?:\/\//i.test(x)))];
  if (!list.length) return { ok: false, error: "Chưa có link sản phẩm hợp lệ", products: [] };
  upsertProductLinksArchive(list.map(link => ({ link, title: "" })));
  const products = [], errors = [];
  for (let i = 0; i < list.length; i++) {
    try { products.push(await resolveProductLink(list[i], i)); }
    catch (error) { errors.push({ link: list[i], error: error.message }); }
  }
  if (products.length) {
    upsertProductLinksArchive(products.map(p => ({ link: p.link, title: p.title || p.productInfo?.title || "" })));
  }
  return { ok: products.length > 0, products, errors, error: products.length ? "" : "Không tải được ảnh từ các link. Một số trang TikTok Shop yêu cầu đăng nhập hoặc chặn truy cập tự động." };
});
ipcMain.handle("files:product-links-archive-save", async (_e, { links } = {}) => {
  const list = extractUrlsFromInput(links);
  if (!list.length) return { ok: true, count: 0, filePath: productLinksArchiveFile };
  const res = upsertProductLinksArchive(list.map(link => ({ link, title: "" })));
  return { ok: !res.locked, ...res };
});
ipcMain.handle("files:product-links-archive-open", async (_e, { links } = {}) => {
  const fromState = [];
  for (const j of (state.jobs || [])) {
    const link = j.productInfo?.sourceLink || j.sourceLink || "";
    if (link) fromState.push({ link, title: j.productInfo?.title || "" });
  }
  const tt = stateStore.getTikTokState();
  for (const j of (tt.jobs || [])) {
    const link = j.productInfo?.sourceLink || "";
    if (link) fromState.push({ link, title: j.productInfo?.title || j.productMatch?.productName || "" });
  }
  const extra = extractUrlsFromInput(links).map(link => ({ link, title: "" }));
  const res = upsertProductLinksArchive([...fromState, ...extra]);
  await shell.openPath(res.filePath);
  return { ok: !res.locked, ...res };
});
ipcMain.handle("files:character", async () => {
  const result = await dialog.showOpenDialog(win, { title: "Chọn ảnh nhân vật cố định", properties: ["openFile"], filters: [{ name: "Ảnh", extensions: ["png", "jpg", "jpeg", "webp"] }] });
  return result.canceled ? "" : (result.filePaths[0] || "");
});
ipcMain.handle("files:preview", (_e, paths) => (paths || []).map((filePath) => {
  try { const ext = path.extname(filePath).toLowerCase(); const mime = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg"; return { path: filePath, name: path.basename(filePath), dataUrl: `data:${mime};base64,${fs.readFileSync(filePath).toString("base64")}` }; } catch { return null; }
}).filter(Boolean));
ipcMain.handle("config:save", (_e, config) => {
  state.config = { ...state.config, ...config };
  muse.port = Number(state.config.port) || 9224;
  saveState(); broadcast(); return state;
});
ipcMain.handle("muse:accounts:list", () => {
  refreshExpiredMuseLimits();
  const accounts = Array.isArray(state.config.museAccounts) ? state.config.museAccounts : [{ id: "default", label: "Muse chính" }];
  return { accounts, active: state.config.museAccount || "default" };
});
ipcMain.handle("muse:accounts:add", async (_e, { label } = {}) => {
  const clean = String(label || "").trim().slice(0, 40);
  if (!clean) return { ok: false, error: "Hãy nhập tên tài khoản Muse" };
  const accounts = Array.isArray(state.config.museAccounts) ? state.config.museAccounts : [{ id: "default", label: "Muse chính" }];
  const id = `${clean.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "muse"}-${Date.now().toString(36)}`;
  accounts.push({ id, label: clean }); state.config.museAccounts = accounts; saveState(); broadcast();
  return { ok: true, account: { id, label: clean } };
});
ipcMain.handle("muse:accounts:switch", async (_e, { accountId } = {}) => {
  if (running || activeJobIds.size) return { ok: false, error: "Hãy Pause/Stop hàng đợi trước khi chuyển tài khoản Muse" };
  const accounts = Array.isArray(state.config.museAccounts) ? state.config.museAccounts : [{ id: "default", label: "Muse chính" }];
  const account = accounts.find(item => item.id === accountId);
  if (!account) return { ok: false, error: "Không tìm thấy tài khoản Muse" };
  const result = await muse.switchProfile(account.id);
  state.config.museAccount = account.id; saveState(); broadcast();
  return { ok: true, account, ...result, needsLogin: true };
});
ipcMain.handle("muse:accounts:remove", async (_e, { accountId } = {}) => {
  if (running || activeJobIds.size) return { ok: false, error: "Hãy Pause/Stop hàng đợi trước khi xóa tài khoản Muse" };
  const targetId = String(accountId || "").trim();
  if (!targetId || targetId === "default") return { ok: false, error: "Không thể xóa tài khoản mặc định (Muse chính)" };
  const accounts = Array.isArray(state.config.museAccounts) ? state.config.museAccounts : [{ id: "default", label: "Muse chính" }];
  const idx = accounts.findIndex(item => item.id === targetId);
  if (idx < 0) return { ok: false, error: "Không tìm thấy tài khoản Muse" };
  const [removed] = accounts.splice(idx, 1);
  state.config.museAccounts = accounts.length ? accounts : [{ id: "default", label: "Muse chính" }];
  if ((state.config.museAccount || "default") === targetId) {
    state.config.museAccount = "default";
    await muse.switchProfile("default").catch(() => { });
  }
  try {
    const profileDir = path.join(dataDir, "chrome-profiles", targetId);
    if (fs.existsSync(profileDir)) fs.rmSync(profileDir, { recursive: true, force: true });
  } catch (_) { }
  saveState(); broadcast();
  return { ok: true, removed, active: state.config.museAccount };
});
ipcMain.handle("muse:open", async () => { await muse.ensureChrome(); return { ok: true, profile: muse.profileName }; });
ipcMain.handle("muse:status", async () => muse.status());
ipcMain.handle("muse:show", async () => ({ ok: await muse.setVisible(true) }));
ipcMain.handle("muse:hide", async () => ({ ok: await muse.setVisible(false) }));
ipcMain.handle("queue:add", (_e, jobs) => {
  const accounts = state.tiktok?.accounts || [];
  for (const input of jobs || []) {
    const motionVariant = Math.max(0, Number(state.config.motionSequence) || 0) % 20;
    state.config.motionSequence = motionVariant + 1;
    const rawChannel = String(input.channel || state.config.videoChannel || accounts[0]?.id || "bubu").trim() || "bubu";
    const matchedAccount = accounts.find(a => a.id === rawChannel || String(a.label || "").toLowerCase() === rawChannel.toLowerCase());
    const channel = matchedAccount ? matchedAccount.id : rawChannel;
    const channelLabel = String(input.channelLabel || matchedAccount?.label || (channel.toLowerCase() === "muagicungtien" ? "Muagicungtien" : channel.toLowerCase() === "bubu" ? "BUBU" : rawChannel)).trim();
    state.queue.push({ id: `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`, prompt: String(input.prompt || "").trim(), productImage: input.productImage || "", productInfo: input.productInfo || null, characterImage: input.characterImage || "", channel, channelLabel, mode: ["fashion", "household", "store", "pet", "talking_ad"].includes(input.mode) ? input.mode : "household", motionVariant, aspect: input.aspect || state.config.aspect, duration: input.duration || state.config.duration, quality: input.quality || state.config.quality, scriptMeta: input.scriptMeta || null, status: "pending", progress: 0, detail: "Chờ chạy", error: "", result: null, createdAt: Date.now() });
  }
  state.queue = state.queue.filter((job) => job.prompt);
  if (running) log(`Đã thêm ${jobs?.length || 0} luồng mới vào phiên đang chạy`);
  saveState(); broadcast(); return state.queue;
});
ipcMain.handle("queue:remove", (_e, ids) => { const set = new Set(ids || []); for (const id of set) if (activeJobIds.has(id)) cancelledJobs.add(id); state.queue = state.queue.filter((j) => !set.has(j.id) || activeJobIds.has(j.id)); saveState(); broadcast(); return { ok: true }; });

ipcMain.handle("adscript:generate", async (_e, options = {}) => {
  const productImages = Array.isArray(options.productImages) ? options.productImages.filter(file => file && fs.existsSync(file)) : [];
  if (!productImages.length) return { ok: false, error: "Hãy chọn ít nhất một ảnh sản phẩm.", results: [] };
  const apiKey = secretStore.getApiKey();
  const results = new Array(productImages.length);
  const usedHooks = [];
  const batchSeed = Math.floor(Math.random() * 1000) + 1;
  let cursor = 0;
  const worker = async () => {
    while (cursor < productImages.length) {
      const productIndex = cursor++;
      const productImage = productImages[productIndex];
      try {
        const script = await generateAdScript({
          apiKey,
          muse,
          model: options.model || state.tiktok?.settings?.geminiModel || "gemini-3.5-flash-lite",
          productImage,
          characterImage: options.characterImage || "",
          template: String(options.template || "auto").trim(),
          idea: String(options.idea || "").trim(),
          style: String(options.style || "review tự nhiên").trim(),
          duration: Math.max(10, Math.min(60, Number(options.duration) || 20)),
          sceneCount: Math.max(2, Math.min(12, Number(options.sceneCount) || 6)),
          productInfo: Array.isArray(options.productInfos) ? (options.productInfos[productIndex] || null) : null,
          batchSeed,
          batchIndex: productIndex,
          avoidHooks: [...usedHooks]
        });
        const firstSceneHook = String(script?.scenes?.[0]?.dialogue || script?.scenes?.[0]?.action || script?.concept || "").trim();
        if (firstSceneHook) usedHooks.push(firstSceneHook.slice(0, 140));
        results[productIndex] = { ok: true, productImage, script };
      } catch (error) {
        results[productIndex] = { ok: false, productImage, error: error.message };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, productImages.length) }, () => worker()));
  return { ok: results.some(item => item?.ok), results, error: results.every(item => !item?.ok) ? "Không tạo được kịch bản nào." : "" };
});

ipcMain.handle("image:choose-refs", async () => {
  const result = await dialog.showOpenDialog(win, {
    title: "Chọn ảnh tham chiếu (tối đa 4 ảnh)",
    properties: ["openFile", "multiSelections"],
    filters: [{ name: "Hình ảnh", extensions: ["png", "jpg", "jpeg", "webp"] }]
  });
  return result.canceled ? [] : result.filePaths.slice(0, 4);
});

ipcMain.handle("image:open-folder", async () => {
  const dir = path.join(downloadDir, "images");
  fs.mkdirSync(dir, { recursive: true });
  await shell.openPath(dir);
  return { ok: true, dir };
});

ipcMain.handle("image:save", async (_e, { dataUrl, prompt } = {}) => {
  const raw = String(dataUrl || "");
  const m = raw.match(/^data:image\/([a-z0-9+.-]+);base64,([\s\S]+)$/i);
  if (!m) return { ok: false, error: "Không có dữ liệu ảnh hợp lệ để lưu." };
  const ext = m[1].toLowerCase().includes("jpeg") ? ".jpg" : m[1].toLowerCase().includes("webp") ? ".webp" : ".png";
  const dateFolder = new Date().toISOString().slice(0, 10);
  const outDir = path.join(downloadDir, "images", dateFolder);
  fs.mkdirSync(outDir, { recursive: true });
  const slug = String(prompt || "image").replace(/[^a-zA-Z0-9\u00C0-\u024F\u1E00-\u1EFF]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "image";
  const outPath = path.join(outDir, `img-${slug}-${Date.now()}${ext}`);
  fs.writeFileSync(outPath, Buffer.from(m[2], "base64"));
  return { ok: true, imagePath: outPath };
});

ipcMain.handle("image:enhance-prompt", async (_e, { prompt, style } = {}) => {
  const base = String(prompt || "").trim();
  if (!base) return { ok: false, error: "Hãy nhập mô tả ban đầu để AI nâng cấp." };
  const styleText = style ? `Phong cách nghệ thuật: ${style}.` : "";
  const instruction = `Hãy nâng cấp mô tả hình ảnh ngắn sau thành 1 prompt tạo ảnh AI chi tiết, giàu hình ảnh (bố cục, ánh sáng, chất liệu, góc máy, hậu cảnh) bằng tiếng Việt rõ ràng. Chỉ trả về đúng đoạn prompt đã nâng cấp, không giải thích thêm.\n${styleText}\nMô tả gốc: ${base}`;
  const apiKey = secretStore.getApiKey();
  if (apiKey) {
    try {
      const model = state.tiktok?.settings?.geminiModel || "gemini-3.5-flash-lite";
      const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: instruction }] }], generationConfig: { temperature: 0.7, maxOutputTokens: 512 } }),
        signal: AbortSignal.timeout(25000)
      });
      if (resp.ok) {
        const data = await resp.json();
        const enhanced = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || "").trim();
        if (enhanced) return { ok: true, prompt: enhanced, provider: `gemini:${model}` };
      }
    } catch (_) {}
  }
  const marker = "--- PROMPT NÂNG CẤP ---";
  const reply = await muse.askTextWithImages(`CHỈ TRẢ LỜI TEXT, KHÔNG TẠO ẢNH HAY VIDEO.\n${instruction}\n${marker}`, [], { marker, timeoutMs: 60000, silent: true });
  return { ok: true, prompt: String(reply || base).trim(), provider: "muse:chat" };
});

async function generateImageWithGemini({ apiKey, prompt, aspect, refImages = [] }) {
  if (!apiKey) throw new Error("Chưa có Gemini API key.");
  const parts = [];
  for (const p of refImages.slice(0, 4)) {
    if (fs.existsSync(p)) {
      const ext = path.extname(p).toLowerCase();
      const mimeType = ext === ".png" ? "image/png" : (ext === ".webp" ? "image/webp" : "image/jpeg");
      parts.push({ inlineData: { mimeType, data: fs.readFileSync(p).toString("base64") } });
    }
  }
  parts.push({ text: `Create a high-quality image with aspect ratio ${aspect}. ${prompt}` });
  const models = ["gemini-2.5-flash-image", "gemini-2.0-flash-exp-image-generation"];
  let lastErr = null;
  for (const model of models) {
    const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: { responseModalities: ["IMAGE", "TEXT"] }
      }),
      signal: AbortSignal.timeout(45000)
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok) {
      const imgPart = (data?.candidates?.[0]?.content?.parts || []).find(pt => pt.inlineData?.data);
      if (imgPart?.inlineData?.data) {
        const mime = imgPart.inlineData.mimeType || "image/png";
        return { dataUrl: `data:${mime};base64,${imgPart.inlineData.data}`, aspect, prompt, provider: `gemini:${model}` };
      }
    }
    lastErr = new Error(data?.error?.message || `Gemini Image HTTP ${resp.status}`);
  }
  throw lastErr || new Error("Gemini không trả về dữ liệu ảnh.");
}

ipcMain.handle("image:generate", async (_e, options = {}) => {
  const rawPrompts = Array.isArray(options.prompts)
    ? options.prompts
    : (options.batch
      ? String(options.prompt || "").split(/\r?\n/).map(s => s.trim()).filter(Boolean)
      : [String(options.prompt || "").trim()].filter(Boolean));
  if (!rawPrompts.length) return { ok: false, error: "Hãy nhập mô tả hình ảnh cần tạo.", results: [] };
  const aspect = String(options.aspect || "9:16").trim();
  const negative = String(options.negative || "").trim();
  const styleLabel = String(options.style || "").trim();
  const backgroundMode = String(options.background || "default").trim();
  const provider = String(options.provider || "auto").trim();
  const countPerPrompt = Math.max(1, Math.min(4, Number(options.count) || 1));
  const refImages = Array.isArray(options.refImages) ? options.refImages.filter(p => p && fs.existsSync(p)).slice(0, 4) : [];
  const apiKey = secretStore.getApiKey();
  const results = [];

  for (const basePrompt of rawPrompts) {
    const decoratedPrompt = [
      basePrompt,
      styleLabel && styleLabel !== "Mặc định · Tự nhiên" ? `Phong cách nghệ thuật: ${styleLabel}.` : "",
      backgroundMode === "transparent_png" ? "Yêu cầu tách nền sạch sẽ (isolated subject on clean solid/transparent background, PNG cutout ready)." : ""
    ].filter(Boolean).join(" ");

    for (let copy = 0; copy < countPerPrompt; copy++) {
      try {
        let res;
        if (provider === "gemini" || provider === "imagen3") {
          res = await generateImageWithGemini({ apiKey, prompt: decoratedPrompt, aspect, refImages });
        } else if (provider === "muse") {
          res = await muse.generateImage({ prompt: decoratedPrompt, aspect, negative, refImages });
        } else {
          if (apiKey) {
            try {
              res = await generateImageWithGemini({ apiKey, prompt: decoratedPrompt, aspect, refImages });
            } catch (_) {
              res = await muse.generateImage({ prompt: decoratedPrompt, aspect, negative, refImages });
            }
          } else {
            res = await muse.generateImage({ prompt: decoratedPrompt, aspect, negative, refImages });
          }
        }
        results.push({ ok: true, prompt: basePrompt, ...res });
      } catch (error) {
        results.push({ ok: false, prompt: basePrompt, error: error.message });
      }
    }
  }
  return {
    ok: results.some(r => r.ok),
    results,
    error: results.every(r => !r.ok) ? (results[0]?.error || "Không tạo được hình ảnh.") : ""
  };
});
ipcMain.handle("queue:delete-completed-videos", async (_e, ids) => {
  const requested = new Set(ids || []);
  const jobs = state.queue.filter((job) => requested.has(job.id) && job.status === "completed" && job.result?.videoPath && !activeJobIds.has(job.id));
  if (!jobs.length) return { ok: false, error: "Chưa chọn video đã hoàn tất nào" };

  const root = path.resolve(downloadDir);
  const candidates = jobs.map((job) => {
    const filePath = path.resolve(job.result.videoPath);
    const relative = path.relative(root, filePath);
    const insideDownloads = relative && !relative.startsWith("..") && !path.isAbsolute(relative);
    const videoExtension = /\.(mp4|webm|mov)$/i.test(filePath);
    return { job, filePath, safe: insideDownloads && videoExtension };
  });
  const safeCandidates = candidates.filter((item) => item.safe);
  if (!safeCandidates.length) return { ok: false, error: "Không có video hợp lệ nằm trong thư mục Media của tool" };

  const confirmation = await dialog.showMessageBox(win, {
    type: "warning",
    buttons: ["Hủy", "Xóa vĩnh viễn"],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    title: "Xóa hàng loạt video đã hoàn tất",
    message: `Xóa vĩnh viễn ${safeCandidates.length} video đã chọn?`,
    detail: "File MP4, dòng Xưởng Video và bài TikTok đang tham chiếu các file này sẽ bị xóa. Ảnh sản phẩm gốc không bị ảnh hưởng. Thao tác này không thể hoàn tác."
  });
  if (confirmation.response !== 1) return { ok: false, cancelled: true, error: "Đã hủy xóa video" };

  const removedJobIds = new Set();
  const deletedPaths = new Set();
  const failed = [];
  for (const item of safeCandidates) {
    try {
      await fs.promises.unlink(item.filePath);
      removedJobIds.add(item.job.id);
      deletedPaths.add(path.normalize(item.filePath).toLowerCase());
    } catch (error) {
      if (error?.code === "ENOENT") {
        removedJobIds.add(item.job.id);
        deletedPaths.add(path.normalize(item.filePath).toLowerCase());
      } else {
        failed.push({ file: path.basename(item.filePath), error: error.message });
      }
    }
  }

  state.queue = state.queue.filter((job) => !removedJobIds.has(job.id));
  if (deletedPaths.size) {
    stateStore.updateTikTokState((tt) => {
      const removedAssetIds = new Set((tt.mediaAssets || [])
        .filter((asset) => deletedPaths.has(path.normalize(asset.path || "").toLowerCase()))
        .map((asset) => asset.id));
      tt.jobs = (tt.jobs || []).filter((job) => !removedAssetIds.has(job.sourceVideoAssetId) && !removedAssetIds.has(job.uploadVideoAssetId));
      tt.mediaAssets = (tt.mediaAssets || []).filter((asset) => !removedAssetIds.has(asset.id));
    });
  }
  saveState();
  log(`Đã xóa vĩnh viễn ${removedJobIds.size} video hoàn tất khỏi Media`);
  broadcast();
  return { ok: true, deleted: removedJobIds.size, failed };
});
ipcMain.handle("queue:retry", (_e, ids) => { const set = new Set(ids || []); for (const job of state.queue) if (set.has(job.id) || (!set.size && job.status === "error")) { job.status = "pending"; job.error = ""; } saveState(); broadcast(); return state.queue; });
ipcMain.handle("queue:run", () => startQueue());
ipcMain.handle("queue:pause", () => { if (!running) return { ok: false, error: "Hàng đợi chưa chạy" }; paused = true; syncControl(); return { ok: true }; });
ipcMain.handle("queue:resume", () => { if (!running) return startQueue(); paused = false; syncControl(); return { ok: true }; });
ipcMain.handle("queue:stop", () => { if (!running) return { ok: false, error: "Hàng đợi chưa chạy" }; stopRequested = true; paused = false; syncControl(); return { ok: true }; });
ipcMain.handle("queue:run-one", (_e, id) => { const job = state.queue.find((j) => j.id === id); if (!job) return { ok: false, error: "Không tìm thấy luồng" }; job.status = "pending"; job.error = ""; job.detail = running ? "Đã đưa vào phiên đang chạy" : "Chờ chạy"; state.queue = [job, ...state.queue.filter((j) => j.id !== id)]; saveState(); broadcast(); return running ? { ok: true } : startQueue(); });
ipcMain.handle("media:scan", async () => ({ ok: true, files: await muse.scanMedia() }));
ipcMain.handle("media:open", async () => { await shell.openPath(downloadDir); return { ok: true, path: downloadDir }; });
ipcMain.handle("media:show", async (_e, filePath) => { if (filePath && fs.existsSync(filePath)) shell.showItemInFolder(filePath); return { ok: true }; });

// TikTok IPC Handlers (US1, US2, US7)
ipcMain.handle("tiktok:accounts:list", () => {
  return stateStore.getTikTokState().accounts;
});
ipcMain.handle("tiktok:accounts:add", async (_e, { label }) => {
  const acc = await accountManager.addAccount(label);
  broadcast();
  return { ok: true, account: acc };
});
ipcMain.handle("tiktok:accounts:check", async (_e, { accountId } = {}) => {
  if (accountId && accountId !== "all") {
    const res = await accountManager.checkAccount(accountId);
    broadcast();
    return { ok: true, ...res };
  } else {
    const accs = stateStore.getTikTokState().accounts || [];
    const results = [];
    for (const a of accs) {
      try {
        const r = await accountManager.checkAccount(a.id);
        results.push({ accountId: a.id, ...r });
      } catch (err) {
        results.push({ accountId: a.id, status: "error", error: err.message });
      }
    }
    broadcast();
    return { ok: true, results };
  }
});
ipcMain.handle("tiktok:accounts:show", async (_e, { accountId } = {}) => {
  if (accountId && accountId !== "all") {
    await accountManager.showAccount(accountId);
  } else {
    const accs = stateStore.getTikTokState().accounts || [];
    for (const a of accs) {
      await accountManager.showAccount(a.id);
    }
  }
  return { ok: true };
});
ipcMain.handle("tiktok:accounts:hide", async (_e, { accountId } = {}) => {
  if (accountId && accountId !== "all") {
    await accountManager.hideAccount(accountId);
  } else {
    const accs = stateStore.getTikTokState().accounts || [];
    for (const a of accs) {
      await accountManager.hideAccount(a.id);
    }
  }
  return { ok: true };
});
ipcMain.handle("tiktok:accounts:pause", async (_e, { accountId }) => {
  const res = accountManager.pauseAccount(accountId);
  broadcast();
  return res;
});
ipcMain.handle("tiktok:accounts:resume", async (_e, { accountId }) => {
  const res = accountManager.resumeAccount(accountId);
  broadcast();
  return res;
});
ipcMain.handle("tiktok:accounts:remove", async (_e, { accountId, removeProfile }) => {
  const res = await accountManager.removeAccount(accountId, removeProfile);
  broadcast();
  return res;
});

ipcMain.handle("tiktok:state:get", () => stateStore.getTikTokState());
ipcMain.handle("tiktok:jobs:add-files", async () => {
  const result = await dialog.showOpenDialog(win, {
    title: "Chọn video để đưa vào hàng đợi TikTok",
    properties: ["openFile", "multiSelections"],
    filters: [{ name: "Video MP4/WebM", extensions: ["mp4", "webm", "mov"] }]
  });
  if (result.canceled || result.filePaths.length === 0) {
    return { added: [], skipped: [] };
  }
  const outcome = await tiktokController.addFiles(result.filePaths);
  broadcast();
  return outcome;
});
ipcMain.handle("tiktok:jobs:add-muse-results", async (_e, { museJobIds }) => {
  const ids = new Set(museJobIds || []);
  const matchingJobs = state.queue
    .filter(j => ids.has(j.id) && j.result?.videoPath)
    .map(j => ({
      id: j.id,
      museJobId: j.id,
      videoPath: j.result.videoPath,
      productInfo: j.productInfo || null,
      productImagePath: j.productImage,
      prompt: j.prompt || j.result.generatedPrompt,
      channel: j.channel || "bubu",
      channelLabel: j.channelLabel || ""
    }));
  const outcome = await tiktokController.addMuseResults(matchingJobs);
  if (state.tiktok?.settings?.autoGenerateContent && outcome.added?.length) {
    outcome.content = await generateTikTokContent(outcome.added.map(item => item.id), { tone: state.tiktok.settings.defaultTone });
  }
  broadcast();
  return outcome;
});
ipcMain.handle("tiktok:jobs:update", async (_e, { jobId, patch, expectedUpdatedAt }) => {
  const outcome = await tiktokController.updateJob(jobId, patch, expectedUpdatedAt);
  broadcast();
  return outcome;
});
ipcMain.handle("tiktok:jobs:remove", async (_e, { jobIds, deleteProcessed }) => {
  const outcome = await tiktokController.removeJobs(jobIds, { deleteProcessed });
  broadcast();
  return outcome;
});
const TRUSTED_VISUAL_MATCH_THRESHOLD = 0.98;
function titleTokens(value) {
  return new Set(String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(x => x.length >= 3 && !["san", "pham", "hang", "moi", "bo", "cua", "cho", "va", "voi"].includes(x)));
}
function titleOverlap(referenceTitle, candidateTitle) {
  const a = titleTokens(referenceTitle), b = titleTokens(candidateTitle);
  if (!a.size || !b.size) return 0;
  let hit = 0; for (const token of a) if (b.has(token)) hit++;
  if (a.size < 2 || hit < 2) return 0;
  return hit / Math.max(1, Math.min(a.size, b.size));
}

function autoLockTrustedProductMatches(jobIds) {
  const ids = new Set(Array.isArray(jobIds) ? jobIds : (jobIds ? [jobIds] : []));
  stateStore.updateTikTokState(s => {
    for (const job of s.jobs) {
      if (ids.size && !ids.has(job.id)) continue;
      const proposal = job.productMatch;
      if (proposal?.confirmed || proposal?.source !== "gemini_title_visual_proposal") continue;
      if (Number(proposal.confidence) < TRUSTED_VISUAL_MATCH_THRESHOLD) continue;
      const catalog = s.showcaseCatalog?.[job.accountId]?.products || [];
      const product = catalog.find(p => String(p.id) === String(proposal.productId)) || proposal.selectedProduct;
      if (!product?.id) continue;
      const locked = lockProduct(product, {
        autoConfirmed: true,
        confidence: proposal.confidence,
        source: "gemini_title_visual_high_confidence"
      });
      locked.reason = proposal.reason || "Ảnh sản phẩm khớp với Showcase ở độ tin cậy rất cao.";
      job.productMatch = locked;
      job.status = "ready";
      job.error = null;
      job.updatedAt = new Date().toISOString();
      const asset = s.mediaAssets.find(a => a.id === job.productImageAssetId);
      if (asset?.fingerprint) {
        s.productMappings = s.productMappings.filter(m => !(m.accountId === job.accountId && m.imageFingerprint === asset.fingerprint));
        s.productMappings.push({
          accountId: job.accountId,
          imageFingerprint: asset.fingerprint,
          productId: String(product.id),
          product,
          confirmedAt: new Date().toISOString(),
          source: "gemini_title_visual_high_confidence"
        });
      }
    }
  });
}

ipcMain.handle("tiktok:jobs:run", async (_e, { jobIds }) => {
  autoLockTrustedProductMatches(jobIds);
  const outcome = await tiktokController.runJobs(jobIds);
  broadcast();
  return outcome;
});
ipcMain.handle("tiktok:jobs:pause", async (_e, { jobIds }) => {
  const outcome = tiktokController.pauseJobs(jobIds);
  broadcast();
  return outcome;
});
ipcMain.handle("tiktok:jobs:resume", async (_e, { jobIds }) => {
  const outcome = tiktokController.resumeJobs(jobIds);
  broadcast();
  return outcome;
});
ipcMain.handle("tiktok:jobs:stop", async (_e, { jobIds }) => {
  const outcome = tiktokController.stopJobs(jobIds);
  broadcast();
  return outcome;
});
ipcMain.handle("tiktok:jobs:retry", async (_e, { jobIds }) => {
  const outcome = tiktokController.retryJobs(jobIds);
  broadcast();
  return outcome;
});
ipcMain.handle("tiktok:jobs:reconcile", async (_e, { jobId, decision, note }) => {
  const outcome = await reconciliationManager.reconcileJob(jobId, decision, { note });
  broadcast();
  return outcome;
});
ipcMain.handle("tiktok:jobs:recalculate-schedule", async (_e, { jobIds }) => {
  const outcome = await tiktokController.recalculateSchedule(jobIds);
  broadcast();
  return outcome;
});

// Audio & Media IPC Handlers (US3)
ipcMain.handle("tiktok:audio:choose-source", async () => {
  const result = await dialog.showOpenDialog(win, {
    title: "Chọn nguồn nhạc (file âm thanh MP3/WAV hoặc video MP4)",
    properties: ["openFile"],
    filters: [{ name: "Audio / Video", extensions: ["mp3", "wav", "m4a", "aac", "mp4", "webm"] }]
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const filePath = result.filePaths[0];
  const probe = await probeMedia(filePath);
  return { path: filePath, name: path.basename(filePath), ...probe };
});

ipcMain.handle("tiktok:audio:process", async (_e, { jobIds }) => {
  const ttState = stateStore.getTikTokState();
  const targetJobs = jobIds && jobIds.length > 0
    ? ttState.jobs.filter(j => jobIds.includes(j.id))
    : ttState.jobs;

  const results = [];
  for (const job of targetJobs) {
    if (!job.audio?.sourcePath || !fs.existsSync(job.audio.sourcePath)) continue;
    const srcAsset = ttState.mediaAssets.find(a => a.id === job.sourceVideoAssetId);
    if (!srcAsset || !fs.existsSync(srcAsset.path)) continue;

    const outName = `mixed-${path.basename(srcAsset.path, path.extname(srcAsset.path))}-${Date.now()}.mp4`;
    const outPath = path.join(ensureDatedFolder(downloadDir), outName);

    try {
      const mixRes = await mixAudio(srcAsset.path, job.audio.sourcePath, outPath, job.audio);
      const assetId = `asset-proc-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      const retentionDate = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();

      stateStore.updateTikTokState(s => {
        s.mediaAssets.push({
          id: assetId,
          kind: "processed_video",
          path: outPath,
          fingerprint: `fp-${outName}`,
          durationSeconds: mixRes.durationSeconds,
          parentAssetId: srcAsset.id,
          retentionEligibleAt: retentionDate,
          pinned: false,
          exists: true
        });

        const j = s.jobs.find(item => item.id === job.id);
        if (j) {
          j.uploadVideoAssetId = assetId;
          j.status = "ready";
          j.updatedAt = new Date().toISOString();
        }
      });
      results.push({ jobId: job.id, ok: true, outPath });
    } catch (err) {
      results.push({ jobId: job.id, ok: false, error: err.message });
    }
  }
  broadcast();
  return { ok: true, results };
});

ipcMain.handle("tiktok:audio:pin", async (_e, { mediaAssetId, pinned }) => {
  stateStore.updateTikTokState(s => {
    const asset = s.mediaAssets.find(a => a.id === mediaAssetId);
    if (asset) {
      asset.pinned = Boolean(pinned);
    }
  });
  broadcast();
  return { ok: true };
});

ipcMain.handle("tiktok:media:cleanup", async (_e, { dryRun }) => {
  const ttState = stateStore.getTikTokState();
  const outcome = await cleanupExpiredMedia(ttState.mediaAssets, { dryRun });
  saveState();
  broadcast();
  return outcome;
});

// Content IPC Handlers (US4)
function productImageForContent(ttState, job) {
  if (!job.productImageAssetId) return {};
  const asset = ttState.mediaAssets.find(a => a.id === job.productImageAssetId);
  if (!asset || !fs.existsSync(asset.path)) return {};
  try {
    const ext = path.extname(asset.path).toLowerCase();
    const mime = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
    return { imageBase64: fs.readFileSync(asset.path).toString("base64"), imageMimeType: mime };
  } catch {
    return {};
  }
}

async function generateTikTokContent(jobIds, options = {}) {
  const normalizedIds = Array.isArray(jobIds) ? jobIds : (jobIds ? [jobIds] : []);
  const apiKey = secretStore.getApiKey();
  if (!apiKey) return { ok: false, error: "Chưa có Gemini API key. Hãy nhập key ở mục AI và bấm Lưu & kiểm tra.", results: [] };

  const ttState = stateStore.getTikTokState();
  const targetJobs = normalizedIds.length > 0
    ? ttState.jobs.filter(j => normalizedIds.includes(j.id))
    : ttState.jobs;
  if (targetJobs.length === 0) return { ok: false, error: "Không tìm thấy video cần viết nội dung.", results: [] };

  stateStore.updateTikTokState(s => {
    for (const job of s.jobs) {
      if (!targetJobs.some(target => target.id === job.id)) continue;
      job.content.generationStatus = "generating";
      job.content.generationError = null;
    }
  });
  broadcast();

  const results = [];
  let cursor = 0;
  const processOne = async (job) => {
    try {
      const image = productImageForContent(ttState, job);
      const gen = await generateContentForJob(job, {
        apiKey,
        model: ttState.settings?.geminiModel || "gemini-3.5-flash-lite",
        tone: options.tone || job.content?.tone || ttState.settings?.defaultTone,
        productInfo: job.productInfo || null,
        ...image
      });
      if (!gen.caption || !gen.title) throw new Error("Gemini trả về caption hoặc tiêu đề rỗng.");
      gen.hashtags = Array.from(new Set([...(gen.hashtags || []), ...(ttState.settings?.defaultHashtags || [])])).slice(0, 8);

      stateStore.updateTikTokState(s => {
        const j = s.jobs.find(item => item.id === job.id);
        if (!j) return;
        if (!j.content) j.content = {};
        if (!Array.isArray(j.content.versionHistory)) j.content.versionHistory = [];
        j.content.versionHistory.push({
          title: j.content.title,
          caption: j.content.caption,
          hashtags: j.content.hashtags,
          cartTitle: j.content.cartTitle,
          savedAt: new Date().toISOString()
        });
        j.content.title = gen.title;
        j.content.caption = gen.caption;
        j.content.hashtags = gen.hashtags;
        j.content.cartTitle = gen.cartTitle;
        j.content.productKeywords = gen.productKeywords;
        j.content.tone = options.tone || j.content.tone || "review";
        j.content.generatedAt = new Date().toISOString();
        j.content.generationStatus = "ready";
        j.content.generationError = null;
        j.updatedAt = new Date().toISOString();
      });
      results.push({ jobId: job.id, ok: true });
    } catch (err) {
      stateStore.updateTikTokState(s => {
        const j = s.jobs.find(item => item.id === job.id);
        if (!j) return;
        j.content.generationStatus = "error";
        j.content.generationError = err.message;
        j.updatedAt = new Date().toISOString();
      });
      results.push({ jobId: job.id, ok: false, error: err.message });
      log(`Lỗi tạo caption AI cho ${job.id}: ${err.message}`);
    }
    broadcast();
  };
  const worker = async () => {
    while (cursor < targetJobs.length) {
      const job = targetJobs[cursor++];
      await processOne(job);
    }
  };
  await Promise.all(Array.from({ length: Math.min(5, targetJobs.length) }, () => worker()));
  const succeeded = results.filter(item => item.ok).length;
  broadcast();
  return { ok: succeeded > 0, succeeded, failed: results.length - succeeded, results, error: succeeded ? null : results[0]?.error };
}

ipcMain.handle("tiktok:content:test-key", async (_e, { apiKey }) => {
  try {
    const res = await generateContentForJob(
      { sourcePrompt: "Xin chào", accountMode: "no_cart" },
      { apiKey, model: "gemini-3.5-flash-lite" }
    );
    return { ok: true, sample: res };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle("tiktok:content:key-status", () => ({
  ok: true,
  configured: secretStore.hasApiKey(),
  maskedKey: secretStore.getMaskedKey()
}));

ipcMain.handle("tiktok:content:save-key", async (_e, { apiKey }) => {
  try {
    const masked = secretStore.saveApiKey(apiKey);
    return { ok: true, maskedKey: masked };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle("tiktok:content:generate", async (_e, { jobIds, options = {} }) => {
  return generateTikTokContent(jobIds, options);
});

ipcMain.handle("tiktok:settings:update", async (_e, { patch = {} }) => {
  stateStore.updateTikTokState(s => {
    s.settings = Object.assign({}, s.settings, patch);
  });
  broadcast();
  return { ok: true, settings: stateStore.getTikTokState().settings };
});

ipcMain.handle("tiktok:content:restore", async (_e, { jobIds }) => {
  stateStore.updateTikTokState(s => {
    const targetJobs = jobIds && jobIds.length > 0
      ? s.jobs.filter(j => jobIds.includes(j.id))
      : s.jobs;

    for (const j of targetJobs) {
      if (j.content?.versionHistory && j.content.versionHistory.length > 0) {
        const prev = j.content.versionHistory.pop();
        j.content.title = prev.title;
        j.content.caption = prev.caption;
        j.content.hashtags = prev.hashtags;
        j.content.cartTitle = prev.cartTitle;
        j.updatedAt = new Date().toISOString();
      }
    }
  });
  broadcast();
  return { ok: true };
});

// Products IPC Handlers (US5)
async function ensureShowcaseSyncVideo() {
  const probePath = path.join(dataDir, "showcase-sync-probe.mp4");
  if (fs.existsSync(probePath) && fs.statSync(probePath).size > 1000) return probePath;
  await execFileAsync("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", "color=c=0x111111:s=360x640:d=3:r=24",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    "-movflags", "+faststart", probePath
  ], { windowsHide: true, timeout: 60000 });
  return probePath;
}

ipcMain.handle("tiktok:products:sync-showcase", async (_e, { accountId }) => {
  const tt = stateStore.getTikTokState();
  const account = tt.accounts.find(a => a.id === accountId);
  if (!account) return { ok: false, error: "Chưa chọn kênh TikTok." };
  const adapter = new StudioAdapter({ cdpPort: account.cdpPort });
  try {
    await accountManager.ensureChrome(account, true, "https://www.tiktok.com/tiktokstudio/upload?lang=vi-VN");
    await adapter.connect(account.cdpPort, null);
    let products = await adapter.collectShowcaseProducts(10);
    products = Array.isArray(products) ? products : [];
    if (!products.length) {
      await adapter.openShowcasePicker();
      products = await adapter.collectShowcaseProducts(10);
      products = Array.isArray(products) ? products : [];
    }
    if (!products.length) {
      const probePath = await ensureShowcaseSyncVideo();
      try {
        await adapter.uploadVideo(probePath);
        const pickerOpened = await adapter.openShowcasePicker();
        if (pickerOpened) products = await adapter.collectShowcaseProducts(10);
        products = Array.isArray(products) ? products : [];
      } finally {
        await adapter.discardCurrentDraft().catch(() => { });
      }
    }
    if (!products.length) {
      return { ok: false, error: "Chưa thấy danh sách sản phẩm Showcase trên tab TikTok. Hãy mở hộp Chọn sản phẩm một lần rồi bấm Đồng bộ lại." };
    }
    let totalCount = products.length;
    stateStore.updateTikTokState(s => {
      const prev = Array.isArray(s.showcaseCatalog?.[accountId]?.products) ? s.showcaseCatalog[accountId].products : [];
      const newIds = new Set(products.map(p => String(p.id)));
      const merged = [...products, ...prev.filter(p => p && p.id && !newIds.has(String(p.id)))];
      totalCount = merged.length;
      s.showcaseCatalog[accountId] = { updatedAt: new Date().toISOString(), products: merged };
    });
    broadcast();
    return { ok: true, count: totalCount, scannedCount: products.length };
  } finally {
    try { await adapter.close(); } catch (_) { }
  }
});

async function extractVideoFrameForMatching(videoPath, jobId) {
  if (!videoPath || !fs.existsSync(videoPath)) return "";
  const outDir = path.join(os.tmpdir(), "muse-link-images");
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `frame-${String(jobId || "job").replace(/[^a-z0-9_-]/gi, "-")}.jpg`);
  for (const ss of ["00:00:02", "00:00:00.5"]) {
    try {
      await execFileAsync("ffmpeg", ["-y", "-ss", ss, "-i", videoPath, "-frames:v", "1", "-q:v", "2", outPath], { timeout: 15000 });
      if (fs.existsSync(outPath) && fs.statSync(outPath).size > 2048) return outPath;
    } catch (_) {}
  }
  return "";
}

let verifyProductsAbortController = null;

ipcMain.handle("tiktok:products:verify-cancel", async () => {
  if (verifyProductsAbortController) {
    verifyProductsAbortController.abort();
    log("tiktok-verify", "Người dùng đã bấm dừng đối chiếu sản phẩm Showcase.");
  }
  return { ok: true };
});

ipcMain.handle("tiktok:products:verify", async (_e, { jobIds } = {}) => {
  const controller = new AbortController();
  verifyProductsAbortController = controller;
  const ids = Array.isArray(jobIds) ? jobIds : (jobIds ? [jobIds] : []);
  const tt = stateStore.getTikTokState();
  const targetJobs = ids.length ? tt.jobs.filter(j => ids.includes(j.id)) : tt.jobs;
  const apiKey = secretStore.getApiKey();
  const verifyJobs = targetJobs.filter(job => job.accountMode !== "no_cart");
  if (verifyJobs.length) {
    stateStore.updateTikTokState(s => {
      for (const job of verifyJobs) {
        const current = s.jobs.find(item => item.id === job.id);
        if (!current) continue;
        current.productMatch = Object.assign({}, current.productMatch || {}, { verificationStatus: "checking", verificationMessage: "Đang đối chiếu ảnh sản phẩm với toàn bộ Showcase..." });
        current.updatedAt = new Date().toISOString();
      }
    });
    broadcast();
  }
  const outcomes = [];
  let verifyCursor = 0;
  const verifyOne = async (job) => {
    const latestTt = stateStore.getTikTokState();
    const catalog = latestTt.showcaseCatalog?.[job.accountId]?.products || [];
    const imageAsset = latestTt.mediaAssets.find(a => a.id === job.productImageAssetId);
    const imageFingerprint = imageAsset?.fingerprint || "";
    const saved = latestTt.productMappings.find(m => m.accountId === job.accountId && m.imageFingerprint === imageFingerprint);
    let match;
    const savedSource = String(saved?.source || "");
    const savedIsTrusted = saved && (
      savedSource === "manual_visual_confirmation" || savedSource === "manual" ||
      (savedSource === "gemini_title_visual_high_confidence" && String(saved.referenceTitle || "").trim())
    );
    if (savedIsTrusted) {
      const product = catalog.find(p => String(p.id) === String(saved.productId)) || saved.product;
      match = product ? lockProduct(product, { autoConfirmed: true, source: "saved_image_mapping" }) : null;
    }
    if (!match && job.productMatch?.source === "gemini_title_visual_proposal" && Number(job.productMatch.confidence) >= TRUSTED_VISUAL_MATCH_THRESHOLD) {
      const product = catalog.find(p => String(p.id) === String(job.productMatch.productId)) || job.productMatch.selectedProduct;
      if (product?.id) {
        match = lockProduct(product, {
          autoConfirmed: true,
          confidence: job.productMatch.confidence,
          source: "gemini_title_visual_high_confidence"
        });
        match.reason = job.productMatch.reason || "Ảnh sản phẩm khớp với Showcase ở độ tin cậy rất cao.";
      }
    }
    if (!match) {
      const existingSource = String(job.productMatch?.source || "");
      const explicitManual = ["manual_visual_confirmation", "manual_confirmation", "manual"].includes(existingSource);
      match = matchProduct({ productId: explicitManual ? (job.productMatch?.productId || "") : "", keyword: "" }, catalog);

      // Fast path 1: Exact Product ID extracted directly from the product link URL
      if (!match.confirmed && catalog.length && job.productInfo?.sourceLink) {
        const rawLink = decodeURIComponent(String(job.productInfo.sourceLink || ""));
        const idMatch = rawLink.match(/(?:\/view\/product\/|product_id["':=\s]+|item_id["':=\s]+)(\d{10,24})/i);
        if (idMatch && idMatch[1]) {
          const exactByLink = catalog.find(p => String(p.id) === String(idMatch[1]));
          if (exactByLink) {
            match = lockProduct(exactByLink, { autoConfirmed: true, confidence: 1, source: "link_product_id" });
            match.reason = `Khớp trực tiếp Product ID từ link: ${exactByLink.id}`;
          }
        }
      }

      // Fast path 2: Strong product title match from link metadata (no AI/image scan needed)
      const linkTitleFast = String(job.productInfo?.title || "").trim();
      if (!match.confirmed && catalog.length && linkTitleFast) {
        const rankedByTitle = catalog.map(p => ({
          product: p,
          score: titleOverlap(linkTitleFast, p.title || p.name)
        })).sort((a, b) => b.score - a.score);
        const best = rankedByTitle[0];
        const second = rankedByTitle[1];
        if (best?.product && (best.score >= 0.55 || (best.score >= 0.40 && (!second || best.score - second.score >= 0.15)))) {
          match = lockProduct(best.product, { autoConfirmed: true, confidence: Math.min(0.99, best.score), source: "link_title_fast_match" });
          match.referenceTitle = linkTitleFast;
          match.reason = `Khớp nhanh theo tên sản phẩm từ link (${Math.round(best.score * 100)}%): ${best.product.title || best.product.name}`;
        }
      }

      // Fallback: AI image/frame matching when link ID and title did not match directly
      let referencePath = imageAsset?.path && fs.existsSync(imageAsset.path) ? imageAsset.path : "";
      if (!match.confirmed && !referencePath) {
        const videoAsset = latestTt.mediaAssets.find(a => a.id === (job.uploadVideoAssetId || job.sourceVideoAssetId));
        const videoPath = videoAsset?.path || job.videoPath || job.filePath || "";
        referencePath = await extractVideoFrameForMatching(videoPath, job.id);
      }
      if (!match.confirmed && referencePath && catalog.length) {
        try {
          const fallbackHint = job.productInfo?.title || job.productInfo?.description || job.content?.title || job.content?.caption || job.prompt || job.sourcePrompt || "";
          const fallbackDesc = job.productInfo?.description || job.content?.caption || job.prompt || job.sourcePrompt || "";
          let visual = null;
          if (apiKey) {
            try {
              visual = await rankShowcaseProducts({
                apiKey,
                model: tt.settings?.geminiModel,
                referencePath,
                // Older link-imported jobs may predate persisted productInfo. Use
                // their product prompt only as a recovery hint; the image check
                // remains mandatory and still decides the final match.
                referenceTitleHint: fallbackHint,
                referenceDescriptionHint: fallbackDesc,
                products: catalog
              });
            } catch (geminiErr) {
              const msg = String(geminiErr?.message || geminiErr || "");
              if (/429|500|502|503|504|quota|rate.?limit|exceeded|hết hạn mức|unavailable|high demand|overloaded|timeout|aborted|fetch failed/i.test(msg)) {
                log("tiktok-verify", `Gemini không khả dụng (${msg.slice(0, 80)}) — chuyển sang dùng Muse để đối chiếu ảnh sản phẩm...`);
                visual = await matchShowcaseWithMuse({
                  muse,
                  referencePath,
                  referenceTitleHint: fallbackHint,
                  referenceDescriptionHint: fallbackDesc,
                  products: catalog,
                  signal: controller.signal
                });
              } else {
                throw geminiErr;
              }
            }
          } else {
            log("tiktok-verify", "Chưa có Gemini API key — dùng Muse để đối chiếu ảnh sản phẩm...");
            visual = await matchShowcaseWithMuse({
              muse,
              referencePath,
              referenceTitleHint: fallbackHint,
              referenceDescriptionHint: fallbackDesc,
              products: catalog,
              signal: controller.signal
            });
          }
          if (visual?.selectedProduct) {
            const linkTitle = String(job.productInfo?.title || job.productInfo?.description || job.prompt || job.sourcePrompt || "").trim();
            const titleCandidates = catalog.map(p => ({
              product: p,
              score: Math.max(
                titleOverlap(visual.referenceTitle, p.title || p.name),
                linkTitle ? titleOverlap(linkTitle, p.title || p.name) : 0
              )
            })).sort((a, b) => b.score - a.score);
            const titleProduct = titleCandidates[0]?.score >= 0.34 ? titleCandidates[0].product : null;
            const selected = titleProduct || visual.selectedProduct;
            const titleEvidence = String(visual.referenceTitle || job.productInfo?.title || job.sourcePrompt || job.prompt || "").trim();
            const titleConfirmed = Boolean(titleEvidence && titleProduct && String(selected.id) === String(titleProduct.id));
            if ((visual.confidence >= TRUSTED_VISUAL_MATCH_THRESHOLD && titleConfirmed) || visual.confidence >= 0.85) {
              match = lockProduct(selected, {
                autoConfirmed: true,
                confidence: visual.confidence,
                source: "gemini_title_visual_high_confidence"
              });
              match.referenceTitle = visual.referenceTitle || titleEvidence || "";
              match.reason = `${visual.reason || "Đã đối chiếu ảnh"}${titleEvidence && titleEvidence.length > 1 ? ` · Khớp ảnh + thông tin: ${titleEvidence}` : " · Khớp trực tiếp qua hình ảnh"}`;
            } else {
              match = {
                confirmed: false,
                autoConfirmed: false,
                confidence: visual.confidence,
                productId: String(selected.id),
                productName: selected.title || selected.name || "",
                productImageUrl: selected.imageUrl || selected.image || "",
                selectedProduct: selected,
                candidates: [selected, ...catalog.filter(p => String(p.id) !== String(selected.id)).sort((a, b) => titleOverlap(visual.referenceTitle, b.title || b.name) - titleOverlap(visual.referenceTitle, a.title || a.name)).slice(0, 4)],
                reason: `${visual.reason || "Chưa đủ xác nhận"}${visual.referenceTitle && visual.referenceTitle.length > 1 ? ` · Tiêu đề đọc được: ${visual.referenceTitle}` : ""}`,
                source: "gemini_title_visual_proposal",
                verifiedAt: new Date().toISOString()
              };
            }
          } else {
            const hint = String(job.productInfo?.title || job.productInfo?.description || job.prompt || job.sourcePrompt || "").trim();
            const hintCandidates = catalog.map(product => ({
              product,
              score: titleOverlap(hint, product.title || product.name)
            })).sort((a, b) => b.score - a.score);
            const best = hintCandidates[0];
            if (best?.product && best.score >= 0.34) {
              match = {
                confirmed: false,
                autoConfirmed: false,
                confidence: 0,
                productId: String(best.product.id),
                productName: best.product.title || best.product.name || "",
                productImageUrl: best.product.imageUrl || best.product.image || "",
                selectedProduct: best.product,
                candidates: hintCandidates.slice(0, 5).map(item => item.product),
                referenceTitle: hint,
                reason: `Ảnh AI chưa trả kết quả; đã tìm ứng viên theo tên/mô tả từ link (${Math.round(best.score * 100)}%). Vui lòng xác nhận ảnh trước khi đăng.`,
                source: "link_title_visual_pending",
                verifiedAt: new Date().toISOString()
              };
            } else {
              match.referenceTitle = visual.referenceTitle || hint;
              match.reason = visual.reason || "Không tìm thấy sản phẩm khớp ảnh và thông tin link.";
              match.matchError = match.reason;
            }
          }
        } catch (error) {
          match.matchError = error.message;
        }
      }
    }
    stateStore.updateTikTokState(s => {
      const j = s.jobs.find(item => item.id === job.id);
      if (!j) return;
      j.productMatch = match;
      if (j.productMatch) {
        j.productMatch.verificationStatus = match?.confirmed ? "success" : "failed";
        j.productMatch.verificationMessage = match?.confirmed
          ? "Đối chiếu thành công: đã khớp sản phẩm Showcase."
          : (match?.matchError || match?.reason || "Không tìm thấy sản phẩm khớp.");
      }
      j.status = match?.confirmed ? "ready" : "waiting_product_confirmation";
      j.updatedAt = new Date().toISOString();
      if (match?.confirmed && imageFingerprint && match.selectedProduct) {
        s.productMappings = s.productMappings.filter(m => !(m.accountId === j.accountId && m.imageFingerprint === imageFingerprint));
        s.productMappings.push({
          accountId: j.accountId,
          imageFingerprint,
          productId: String(match.productId),
          product: match.selectedProduct,
          confirmedAt: new Date().toISOString(),
          source: match.source,
          referenceTitle: match.referenceTitle || job.productMatch?.referenceTitle || ""
        });
      }
    });
    outcomes.push({ jobId: job.id, confirmed: Boolean(match?.confirmed), candidates: match?.candidates?.length || 0, error: match?.matchError || "" });
    broadcast();
  };
  const verifyWorker = async () => {
    while (verifyCursor < verifyJobs.length && !controller.signal.aborted) {
      const job = verifyJobs[verifyCursor++];
      await verifyOne(job);
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(2, verifyJobs.length) }, () => verifyWorker()));
    if (controller.signal.aborted) {
      stateStore.updateTikTokState(s => {
        for (const job of verifyJobs) {
          const j = s.jobs.find(item => item.id === job.id);
          if (j && j.productMatch?.verificationStatus === "checking") {
            j.productMatch.verificationStatus = "idle";
            j.productMatch.verificationMessage = "Đã dừng đối chiếu theo yêu cầu.";
            j.updatedAt = new Date().toISOString();
          }
        }
      });
    }
  } finally {
    if (verifyProductsAbortController === controller) verifyProductsAbortController = null;
  }
  broadcast();
  return { ok: true, cancelled: controller.signal.aborted, outcomes };
});

ipcMain.handle("tiktok:jobs:pick-product-image", async (_e, { jobId } = {}) => {
  const result = await dialog.showOpenDialog(win, {
    title: "Chọn ảnh sản phẩm đối chiếu Showcase",
    properties: ["openFile"],
    filters: [{ name: "Ảnh sản phẩm", extensions: ["png", "jpg", "jpeg", "webp"] }]
  });
  if (result.canceled || !result.filePaths[0]) return { ok: false, cancelled: true };
  const imgPath = result.filePaths[0];
  let fingerprint = "";
  try { fingerprint = sha256File(imgPath); } catch (_) {}
  const assetId = `asset-img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  stateStore.updateTikTokState(s => {
    const j = s.jobs.find(item => item.id === jobId);
    if (!j) return;
    s.mediaAssets.push({ id: assetId, kind: "product_image", path: imgPath, fingerprint, createdAt: new Date().toISOString() });
    j.productImageAssetId = assetId;
    j.updatedAt = new Date().toISOString();
  });
  broadcast();
  return { ok: true, path: imgPath, assetId };
});

ipcMain.handle("tiktok:products:confirm", async (_e, { jobId, productId }) => {
  stateStore.updateTikTokState(s => {
    const j = s.jobs.find(item => item.id === jobId);
    if (j) {
      const catalog = s.showcaseCatalog?.[j.accountId]?.products || [];
      const product = catalog.find(p => String(p.id) === String(productId)) || j.productMatch?.candidates?.find(p => String(p.id) === String(productId));
      if (!product) throw new Error("Product ID không tồn tại trong Showcase đã đồng bộ.");
      j.productMatch = lockProduct(product, { source: "manual_visual_confirmation" });
      const asset = s.mediaAssets.find(a => a.id === j.productImageAssetId);
      if (asset?.fingerprint) {
        s.productMappings = s.productMappings.filter(m => !(m.accountId === j.accountId && m.imageFingerprint === asset.fingerprint));
        s.productMappings.push({ accountId: j.accountId, imageFingerprint: asset.fingerprint, productId: String(product.id), product, confirmedAt: new Date().toISOString(), source: "manual_visual_confirmation" });
      }
      j.status = "ready";
      j.updatedAt = new Date().toISOString();
    }
  });
  broadcast();
  return { ok: true };
});

ipcMain.handle("app:relaunch", () => {
  try { saveState(); } catch (_) {}
  app.relaunch();
  app.exit(0);
  return { ok: true };
});

function setupAutoReloadOnAsarChange() {
  try {
    const asarPath = path.join(rootDir, "resources", "app.asar");
    if (!app.isPackaged || !fs.existsSync(asarPath)) return;
    let lastMtime = fs.statSync(asarPath).mtimeMs;
    const timer = setInterval(() => {
      try {
        if (!fs.existsSync(asarPath)) return;
        const stat = fs.statSync(asarPath);
        if (stat.mtimeMs > lastMtime + 200 && stat.size > 100 * 1024) {
          lastMtime = stat.mtimeMs;
          if (!running && activeJobIds.size === 0) {
            log("Phát hiện bản cập nhật app.asar mới — tự động khởi động lại để áp dụng...");
            saveState();
            app.relaunch();
            app.exit(0);
          } else {
            log("Phát hiện bản cập nhật mới (đang có luồng chạy; bấm 🔄 ở góc trên để nạp lại sau khi xong).");
          }
        }
      } catch (_) {}
    }, 2500);
    if (typeof timer.unref === "function") timer.unref();
  } catch (_) {}
}

app.whenReady().then(() => {
  createWindow();
  setupAutoReloadOnAsarChange();
});
app.on("before-quit", () => {
  try {
    tiktokController.stopJobs();
    saveState();
  } catch (_) { }
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
