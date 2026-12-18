"use strict";

const fs = require("fs");
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");
const { Readable } = require("stream");
const { pipeline } = require("stream/promises");
const { probeMedia } = require("./services/media-probe");
const { ensureDatedFolder } = require("./core/date-folders");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function outputInfoForMode(mode) {
  return ({
    fashion: { prefix: "thoi-trang", folder: "thoi-trang" },
    household: { prefix: "gia-dung", folder: "gia-dung" },
    store: { prefix: "cua-hang", folder: "cua-hang" },
    pet: { prefix: "thucung", folder: "thu-cung" },
    talking_ad: { prefix: "quangcao-noi", folder: "quang-cao-noi" }
  })[String(mode || "")] || { prefix: "video", folder: "khac" };
}

function sanitizeChannelFolder(name) {
  return String(name || "")
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "");
}

function outputInfoForChannel(channel, channelLabel = "") {
  if (channel && typeof channel === "object") {
    return outputInfoForChannel(channel.id || channel.label || "", channel.label || channelLabel || "");
  }
  const rawId = String(channel || "").trim();
  const normalized = rawId.toLowerCase();
  if (!rawId || normalized === "bubu") return { id: "bubu", label: "BUBU", folder: "BUBU" };
  if (normalized === "muagicungtien") return { id: "muagicungtien", label: "Muagicungtien", folder: "Muagicungtien" };
  const label = String(channelLabel || rawId).trim() || "BUBU";
  const folder = sanitizeChannelFolder(label) || sanitizeChannelFolder(rawId) || "BUBU";
  return { id: rawId, label, folder };
}

function isTransientCdpError(error) {
  const message = String(error?.message || error || "");
  return /Runtime\.evaluate timeout|CDP connection timeout|Cannot connect to Chrome|CDP socket|WebSocket|execution context|context was destroyed|cannot find default execution context|target closed|session closed/i.test(message);
}

function httpJson(url, timeout = 3000, method = "GET") {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { timeout, method }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => {
        try { resolve(JSON.parse(body)); } catch (error) { reject(error); }
      });
    });
    req.on("timeout", () => req.destroy(new Error("HTTP timeout")));
    req.on("error", reject);
    req.end();
  });
}

function findChrome() {
  const candidates = [
    process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Google", "Chrome", "Application", "chrome.exe"),
    process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Google", "Chrome", "Application", "chrome.exe"),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Google", "Chrome", "Application", "chrome.exe"),
    process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Microsoft", "Edge", "Application", "msedge.exe"),
    process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Microsoft", "Edge", "Application", "msedge.exe")
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate)) || "";
}

class CDP {
  constructor(url) {
    this.url = url;
    this.ws = null;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
  }
  async connect() {
    if (typeof WebSocket !== "function") throw new Error("Electron runtime does not provide WebSocket");
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return;
    const socket = new WebSocket(this.url);
    this.ws = socket;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("CDP connection timeout")), 8000);
      socket.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
      socket.addEventListener("error", () => { clearTimeout(timer); reject(new Error("Cannot connect to Chrome")); }, { once: true });
    });
    socket.addEventListener("message", (event) => {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (!message.id) {
        const listeners = this.listeners.get(message.method) || [];
        listeners.slice().forEach((listener) => listener(message.params || {}));
        return;
      }
      if (!this.pending.has(message.id)) return;
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result || {});
    });
    socket.addEventListener("close", () => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.rejectPending(new Error("CDP socket closed"));
    });
  }
  rejectPending(error) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
  once(method, timeout = 10000) {
    return new Promise((resolve, reject) => {
      const listener = (params) => {
        clearTimeout(timer);
        const listeners = this.listeners.get(method) || [];
        this.listeners.set(method, listeners.filter((item) => item !== listener));
        resolve(params);
      };
      const timer = setTimeout(() => {
        const listeners = this.listeners.get(method) || [];
        this.listeners.set(method, listeners.filter((item) => item !== listener));
        reject(new Error(`${method} timeout`));
      }, timeout);
      this.listeners.set(method, [...(this.listeners.get(method) || []), listener]);
    });
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error("CDP socket is not connected"));
        return;
      }
      const id = ++this.id;
      const timer = setTimeout(() => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new Error(`${method} timeout`));
      }, 30000);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async evaluate(expression, awaitPromise = true) {
    const result = await this.send("Runtime.evaluate", { expression, awaitPromise, returnByValue: true, userGesture: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.exception?.value || result.exceptionDetails.text || "Browser evaluation failed");
    return result.result ? result.result.value : undefined;
  }
  async recover() {
    this.close();
    await delay(500);
    await this.connect();
    await this.send("Runtime.enable");
    await this.send("Page.enable");
  }
  close() {
    const socket = this.ws;
    this.ws = null;
    this.rejectPending(new Error("CDP socket closed"));
    try { socket && socket.close(); } catch { }
  }
}

class MuseController {
  constructor(options) {
    this.dataDir = options.dataDir;
    this.downloadDir = options.downloadDir;
    this.port = options.port || 9224;
    this.profileName = String(options.profileName || "default").replace(/[^a-z0-9_-]/gi, "-") || "default";
    this.log = options.log || (() => { });
    this.chrome = null;
    this.hidden = false;
    this.windowSequence = 0;
    this._ensureChromePromise = null;
    this._nativeHideTimer = null;
    this._claimedDownloadPaths = new Set();
  }

  _withOpenTabLock(fn) {
    // Every job owns a distinct target/client, so opening windows concurrently
    // is safe and avoids serialising the full page-load time for the batch.
    return Promise.resolve().then(fn);
  }

  _withSendLock(fn) {
    // File chooser interception is target-scoped. Keep image + prompt atomic
    // inside each job, but do not block unrelated Muse windows.
    return Promise.resolve().then(fn);
  }

  async ensureChrome() {
    if (this._ensureChromePromise) return this._ensureChromePromise;
    this._ensureChromePromise = this._ensureChrome();
    try { return await this._ensureChromePromise; }
    finally { this._ensureChromePromise = null; }
  }

  async switchProfile(profileName) {
    const next = String(profileName || "default").replace(/[^a-z0-9_-]/gi, "-") || "default";
    if (next === this.profileName) return { ok: true, profile: next };
    if (this.chrome && !this.chrome.killed) {
      try { this.chrome.kill(); } catch { }
      await delay(500);
    }
    this.chrome = null;
    this.profileName = next;
    return { ok: true, profile: next };
  }

  async _ensureChrome() {
    try {
      await httpJson(`http://127.0.0.1:${this.port}/json/version`, 1000);
      return;
    } catch { }
    const binary = findChrome();
    if (!binary) throw new Error("Không tìm thấy Google Chrome hoặc Microsoft Edge");
    const profile = path.join(this.dataDir, `muse-profile-${this.profileName}`);
    fs.mkdirSync(profile, { recursive: true });
    fs.mkdirSync(this.downloadDir, { recursive: true });
    const args = [
      `--remote-debugging-port=${this.port}`,
      "--remote-debugging-address=127.0.0.1",
      "--remote-allow-origins=*",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-blink-features=AutomationControlled",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "https://muse.ai/"
    ];
    this.chrome = spawn(binary, args, { detached: false, windowsHide: false, stdio: "ignore" });
    this.log("Đã mở Chrome profile riêng cho Muse.ai");
    for (let i = 0; i < 30; i++) {
      await delay(500);
      try { await httpJson(`http://127.0.0.1:${this.port}/json/version`, 1000); return; } catch { }
    }
    throw new Error("Chrome không mở được cổng điều khiển");
  }

  _runPowerShell(script, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const encoded = Buffer.from(script, "utf16le").toString("base64");
      const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      let output = "";
      let errorOutput = "";
      const timer = setTimeout(() => { try { child.kill(); } catch { } reject(new Error("Windows visibility command timeout")); }, timeoutMs);
      child.stdout.on("data", (chunk) => { output += chunk; });
      child.stderr.on("data", (chunk) => { errorOutput += chunk; });
      child.once("error", (error) => { clearTimeout(timer); reject(error); });
      child.once("exit", (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(output.trim());
        else reject(new Error(errorOutput.trim() || `PowerShell exit ${code}`));
      });
    });
  }

  async _setNativeChromeWindowsVisible(visible) {
    if (process.platform !== "win32") return 0;
    const port = Math.max(1, Number(this.port) || 19324);
    const script = `$ErrorActionPreference='Stop'\n` +
      `$token='--remote-debugging-port=${port}'\n` +
      `$ids=@(Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'chrome.exe' -or $_.Name -eq 'msedge.exe') -and $_.CommandLine -like \"*$token*\" } | ForEach-Object { [int]$_.ProcessId })\n` +
      `if($ids.Count -eq 0){Write-Output 0;exit 0}\n` +
      `Add-Type -TypeDefinition @'\n` +
      `using System;\nusing System.Runtime.InteropServices;\npublic static class MuseWindowVisibility {\n` +
      `  private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);\n` +
      `  [DllImport(\"user32.dll\")] private static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lp);\n` +
      `  [DllImport(\"user32.dll\")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);\n` +
      `  [DllImport(\"user32.dll\")] private static extern bool ShowWindow(IntPtr hWnd, int cmd);\n` +
      `  public static int Apply(int[] ids, bool visible) { int count=0; EnumWindows(delegate(IntPtr h, IntPtr l) { uint pid; GetWindowThreadProcessId(h,out pid); if(Array.IndexOf(ids,(int)pid)>=0){ShowWindow(h,visible?9:0);count++;} return true; },IntPtr.Zero); return count; }\n` +
      `}\n'@\n` +
      `$count=[MuseWindowVisibility]::Apply([int[]]$ids,${visible ? "$true" : "$false"})\nWrite-Output $count`;
    const result = await this._runPowerShell(script);
    return Number.parseInt(result, 10) || 0;
  }

  _scheduleNativeHide() {
    if (!this.hidden || process.platform !== "win32") return;
    clearTimeout(this._nativeHideTimer);
    this._nativeHideTimer = setTimeout(() => { this._setNativeChromeWindowsVisible(false).catch(() => { }); }, 300);
  }

  async pageClient() {
    await this.ensureChrome();
    const targets = await httpJson(`http://127.0.0.1:${this.port}/json/list`);
    let target = targets.find((item) => item.type === "page" && /muse\.ai/i.test(item.url || ""));
    if (!target) {
      target = await httpJson(`http://127.0.0.1:${this.port}/json/new?${encodeURIComponent("https://muse.ai/")}`, 5000, "PUT");
      await delay(1500);
    }
    const client = new CDP(target.webSocketDebuggerUrl);
    await client.connect();
    await client.send("Runtime.enable");
    await client.send("Page.enable");
    await client.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: this.downloadDir }).catch(() => { });
    return { client, target };
  }

  async status() {
    const { client } = await this.pageClient();
    try {
      return await client.evaluate(`(async()=>{try{const r=await fetch('https://muse.ai/api/session',{credentials:'include'});const d=await r.json().catch(()=>({}));return {ok:r.ok,status:r.status,session:d,url:location.href,title:document.title};}catch(e){return {ok:false,error:String(e),url:location.href};}})()`);
    } finally { client.close(); }
  }

  async openFreshThread() {
    return this._withOpenTabLock(async () => {
      await this.ensureChrome();
      const version = await httpJson(`http://127.0.0.1:${this.port}/json/version`, 5000);
      const browserClient = new CDP(version.webSocketDebuggerUrl);
      await browserClient.connect();
      let targetId = "";
      try {
        // Open the dedicated thread window in the background. Showing /thread/new
        // before the composer is ready creates the blank white windows users saw.
        const created = await browserClient.send("Target.createTarget", { url: "https://muse.ai/thread/new", newWindow: true, background: true });
        targetId = created.targetId || "";
      } catch (error) {
        browserClient.close();
        throw new Error(`Không tạo được cửa sổ Chrome riêng: ${error.message}`);
      }
      let target = null;
      for (let i = 0; i < 30; i++) {
        const targets = await httpJson(`http://127.0.0.1:${this.port}/json/list`, 5000);
        target = targets.find((item) => item.id === targetId || item.targetId === targetId);
        if (target?.webSocketDebuggerUrl) break;
        await delay(200);
      }
      if (!target?.webSocketDebuggerUrl) { browserClient.close(); throw new Error("Không tìm thấy tab trong cửa sổ Chrome mới"); }
      const client = new CDP(target.webSocketDebuggerUrl);
      await client.connect();
      await client.send("Runtime.enable");
      await client.send("Page.enable");
      await client.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: this.downloadDir }).catch(() => { });
      client.targetId = targetId;
      try {
        const initialWindow = await browserClient.send("Browser.getWindowForTarget", { targetId });
        client.windowId = initialWindow.windowId;
        await browserClient.send("Browser.setWindowBounds", { windowId: initialWindow.windowId, bounds: { windowState: "minimized" } });
      } catch { }
      this._scheduleNativeHide();
      let readyState = null;
      for (let i = 0; i < 120; i++) {
        try {
          readyState = await client.evaluate(`({url:location.href,path:location.pathname,hasComposer:!!document.querySelector('[data-hatch-composer-chrome="true"] textarea,textarea[aria-label="Message"],textarea[placeholder="Message"]'),bodyReady:!!document.body})`);
          if (/^\/thread\//.test(readyState?.path || "") && readyState?.hasComposer) break;
        } catch (error) {
          if (!isTransientCdpError(error)) throw error;
          await client.recover().catch(() => { });
        }
        await delay(500);
        if (i === 119) { browserClient.close(); client.close(); throw new Error("Muse chưa tải xong ô Message trong Side chat mới"); }
      }
      browserClient.close();
      return client;
    });
  }

  async revealThreadWindow(client) {
    if (this.hidden || !client?.targetId) return;
    let browserClient;
    try {
      const version = await httpJson(`http://127.0.0.1:${this.port}/json/version`, 5000);
      browserClient = new CDP(version.webSocketDebuggerUrl);
      await browserClient.connect();
      const screen = await client.evaluate(`({width:screen.availWidth||1920,height:screen.availHeight||1040})`);
      const cols = screen.width >= 1500 ? 3 : 2;
      const rows = screen.height >= 850 ? 2 : 1;
      const slot = this.windowSequence++ % (cols * rows);
      const width = Math.floor(screen.width / cols);
      const height = Math.floor(screen.height / rows);
      const windowInfo = await browserClient.send("Browser.getWindowForTarget", { targetId: client.targetId });
      await browserClient.send("Browser.setWindowBounds", { windowId: windowInfo.windowId, bounds: { left: (slot % cols) * width, top: Math.floor(slot / cols) * height, width, height, windowState: "normal" } });
    } catch { }
    finally { browserClient?.close(); }
  }

  isFashionTryOn(job = {}) {
    if (!job.characterImage) return false;
    if (String(job.mode || '').toLowerCase() === 'fashion') return true;
    if (this.isProductUsage(job)) return false;
    const text = String(job.prompt || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const signals = [
      "virtual try-on", "virtual try on", "try-on", "try on", "outfit", "clothing", "garment",
      "fashion model", "wear this", "wearing the", "change clothes", "replace the clothes",
      "thay do", "thu do", "thay trang phuc", "trang phuc", "quan ao", "thoi trang",
      "cho mau mac", "cho nhan vat mac", "mac len nguoi", "mac bo do", "mac ao", "mac quan",
      "mac vay", "mac dam", "ao khoac", "ao so mi", "ao thun", "quan jean", "quan tay",
      "vay lien", "dam lien"
    ];
    return text.includes("fashion_try_on_mode") || signals.some((signal) => text.includes(signal));
  }

  isAcrylicBoxScene(job = {}) {
    const text = String(job.prompt || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const hasBox = text.includes("hop mica") || text.includes("mica/acrylic") || text.includes("acrylic box") || text.includes("acrylic case");
    const hasPresenter = text.includes("ban tay") || text.includes("cam quai") || text.includes("hand") || text.includes("present");
    return hasBox && hasPresenter;
  }

  isPetAccessory(job = {}) {
    if (String(job.mode || "").toLowerCase() === "pet") return true;
    const text = String(job.prompt || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    return text.includes("pet_accessory_mode") || ["thu cung", "phu kien cho", "phu kien meo", "pet accessory", "dog accessory", "cat accessory"].some((signal) => text.includes(signal));
  }

  isProductUsage(job = {}) {
    const text = String(job.prompt || "").toLowerCase();
    return text.includes("product_usage_mode")
      || text.includes("video người dùng sử dụng sản phẩm, không lời giới thiệu")
      || text.includes("không có lời nói giới thiệu")
      || text.includes("người dùng trực tiếp trải nghiệm và sử dụng chính sản phẩm");
  }

  isTalkingAd(job = {}) {
    if (this.isProductUsage(job)) return false;
    if (String(job.mode || "").toLowerCase() === "talking_ad") return true;
    const text = String(job.prompt || "").toLowerCase();
    return text.includes("talking_ad_mode") || text.includes("quảng cáo có nhân vật nói") || text.includes("công xưởng review") || text.includes("factory_review") || text.includes("người dẫn giới thiệu sản phẩm tại xưởng");
  }

  buildVideoPrompt(job) {
    const seconds = parseInt(job.duration, 10) || 8;
    const aspect = job.aspect || "9:16";
    const quality = job.quality || "1K";
    const resolution = quality === "4K" ? "4K Ultra HD 2160p" : quality === "2K" ? "2K QHD 1440p" : "1K high definition";
    const fashionTryOn = this.isFashionTryOn(job);
    const petAccessory = this.isPetAccessory(job);
    const productUsage = !fashionTryOn && !petAccessory && this.isProductUsage(job);
    const talkingAd = !fashionTryOn && !petAccessory && !productUsage && this.isTalkingAd(job);
    const factoryReview = talkingAd && /công xưởng review|factory_review|người dẫn giới thiệu sản phẩm tại xưởng/i.test(String(job.prompt || ""));
    const acrylicBoxScene = !fashionTryOn && !petAccessory && !talkingAd && !productUsage && this.isAcrylicBoxScene(job);
    const identity = job.characterImage
      ? fashionTryOn
        ? " Strictly preserve the exact face, hairstyle, hair color, skin tone, body shape, body proportions and identity from the CHARACTER REFERENCE. Do NOT preserve that person's original clothing."
        : petAccessory
          ? " Strictly preserve the exact species, breed appearance, coat colors, markings, size and identity of the PET REFERENCE."
          : (talkingAd || productUsage)
            ? " Strictly preserve the exact face, hairstyle, hair color, skin tone, body shape, clothing and identity from the CHARACTER REFERENCE in every scene."
            : " Strictly preserve the exact face, hair, clothing, and identity shown in the attached character reference image."
      : "";
    const phase1 = Math.max(1, Math.round(seconds * 0.25));
    const phase2 = Math.max(phase1 + 1, Math.round(seconds * 0.5));
    const phase3 = Math.max(phase2 + 1, Math.round(seconds * 0.75));
    const fashionEntrances = [
      "Enter from frame-left with two diagonal steps toward center.",
      "Enter from frame-right with two measured runway steps.",
      "Begin centered, step backward once and forward once.",
      "Begin in a side profile and take two lateral steps toward center.",
      "Begin facing front, walk two steps away, then return one step toward camera."
    ];
    const fashionTurns = [
      "Turn 35 degrees left and finish in a front three-quarter pose.",
      "Pivot 40 degrees right, briefly show the side fit, then return near-front.",
      "Rotate slowly from side profile to front without repeating the starting pose.",
      "Cross one foot naturally and make a controlled half-turn before settling."
    ];
    const fashionGestures = [
      "The single free hand smooths the waistband once.",
      "The single free hand adjusts one cuff once.",
      "The single free hand briefly touches the outer pocket, then relaxes.",
      "The single free hand releases the top or trouser hem once, then rests at the waist."
    ];
    const fashionCameras = [
      "The camera tracks right with clear background parallax.",
      "The camera tracks left at waist height.",
      "The camera makes a gentle right arc while keeping the full body visible.",
      "The camera performs a small smooth dolly-in only during the final pose.",
      "The camera makes a slow left arc and ends on a full-body hero frame."
    ];
    const fashionVariationCount = 20;
    const variationKey = String(job.id || job.requestToken || job.productImage || Date.now());
    const hashedVariation = [...variationKey].reduce((sum, ch) => ((sum * 31) + ch.charCodeAt(0)) >>> 0, 0) % fashionVariationCount;
    const variationIndex = Number.isFinite(Number(job.motionVariant)) ? Math.abs(Number(job.motionVariant)) % fashionVariationCount : hashedVariation;
    const fashionVariation = `${fashionEntrances[variationIndex % fashionEntrances.length]} ${fashionTurns[Math.floor(variationIndex / fashionEntrances.length) % fashionTurns.length]} ${fashionGestures[(variationIndex * 3) % fashionGestures.length]} ${fashionCameras[(variationIndex * 2) % fashionCameras.length]}`;
    const petComedies = [
      "The pet first pretends not to care, then immediately returns and claims the product possessively.",
      "The pet performs a serious boss-like inspection, gives one comic suspicious look, then approves the product.",
      "A hand presents the product; the impatient pet gently reaches toward it before the demonstration is ready.",
      "The pet sniffs cautiously, steps back once in comic doubt, then comes forward and uses the product confidently.",
      "The pet tries to walk away with the product after the demo, creating a playful 'this belongs to me now' ending.",
      "The pet watches a human hand demonstrate once, then copies the intended action in a charming, playful way.",
      "Show a quick before-and-after mood change: bored before the product, visibly engaged and happy after using it.",
      "The pet guards the product like a tiny security officer, then relaxes beside it for the final hero shot.",
      "The pet is overly elegant for two seconds, then makes one harmless goofy movement before returning to the product.",
      "The product arrives like a surprise gift; the pet circles once with curiosity, then starts the correct use action.",
      "The pet waits impatiently while the product is prepared, makes one comic head tilt, then demonstrates it correctly.",
      "After using the product, the pet refuses to leave the frame and deliberately settles beside it for the ending."
    ];
    const petCameras = [
      "Use a low pet-eye-level tracking shot with clear background parallax.",
      "Begin with a medium-wide shot, then make a smooth 15-degree arc around the action.",
      "Track laterally as the pet moves, then finish with a steady product-and-pet two-shot.",
      "Use one clear wide-to-medium cut and a gentle final push-in; never fake motion with a still-image zoom."
    ];
    const petVariationCount = petComedies.length;
    const petVariationIndex = variationIndex % petVariationCount;
    const petVariation = `${petComedies[petVariationIndex]} ${petCameras[(petVariationIndex * 3) % petCameras.length]}`;
    const stitching = seconds > 10 ? `\n\nQUY TẮC BẮT BUỘC CHỈ TẠO 1 VIDEO DUY NHẤT (SINGLE-CLIP GENERATION ONLY):\nTuyệt đối KHÔNG chia kịch bản thành 2–3 clip 5–10 giây hay gọi công cụ tạo video nhiều lần trong luồng này để ghép nối (vì sẽ tốn hết lượt tạo video của tài khoản). Hãy tạo ĐÚNG MỘT video MP4 duy nhất trong 1 lần gọi (ưu tiên đúng ${seconds} giây nếu hệ thống hỗ trợ, hoặc thời lượng đơn lẻ tối đa hiện có) rồi đính kèm ngay video đó.` : "";
    const requestToken = job.requestToken || `MVF-${Date.now()}`;
    const hardProductLock = fashionTryOn ? `VIRTUAL TRY-ON ROLE MAP — HIGHEST PRIORITY:\n` +
      `There are two attached references with different roles. The FIRST attached image is the CHARACTER REFERENCE and supplies only the person's exact face, hairstyle, hair color, skin tone, body shape, body proportions and identity. The SECOND attached image is the OUTFIT REFERENCE and is immutable ground truth for the new clothing. Never swap these roles.\n` +
      `Dress the person in the COMPLETE outfit shown in the SECOND image. If it contains a top AND trousers/skirt/shorts, replace BOTH pieces together as one coordinated set; never replace only the top, only the bottom, or invent a substitute. If it contains layers, shoes, belt or visible accessories, reproduce every visible piece in the correct order. Preserve each garment's category, complete silhouette, fit, exact length and hem position, neckline, collar, sleeves, cuffs, waist, layers, fabric, texture, seams, pockets, buttons, fasteners, prints, logo, text, colors and every visible design detail. The trouser/skirt hem must stop at the same relative height as in the SECOND reference; never make it longer, shorter, wider or slimmer. Do not substitute a similar garment, redesign it, recolor it, add or remove pieces, or keep any visible part of the character's old outfit.\n` +
      `This is a real full-wardrobe replacement, not a pasted clothing sticker. Fit and drape the complete outfit naturally over the preserved body with correct anatomy, cloth folds, gravity and contact. Keep the face and body identity stable in every frame. Prevent cloth/body intersections, extra limbs, changing body size, changing garment length, changing patterns, disappearing pieces and wardrobe flicker. The outfit must remain the same complete set from first frame to last frame. Reject and regenerate any clip in which even one garment piece is missing, duplicated, merged incorrectly or different from the reference.\n` +
      `ABSOLUTE TWO-ARM ANATOMY LOCK — HIGHEST PRIORITY:\nThe model has exactly TWO arms, TWO hands, TEN fingers and no other limb. One existing hand continuously holds the phone directly in front of the face; that phone-hand may follow the head but must never release, duplicate, split, swap sides or touch the clothes. Only the one remaining existing free hand may adjust the garment, and it may touch only one garment area at a time. Never create a third arm, third hand, floating hand, duplicated forearm, extra fingers, fused limbs, hidden replacement arm or hand emerging from the torso/clothing. Do not show both a phone-holding hand and two garment-adjusting hands. If any extra limb appears in any frame, reject and regenerate that clip before stitching.` : petAccessory ? `PET ACCESSORY ROLE MAP & PRODUCT LOCK — HIGHEST PRIORITY:\n` +
        `The FIRST attached image is the PRODUCT REFERENCE and immutable ground truth for the pet accessory. If a SECOND image exists, it is the PET REFERENCE and supplies only the pet's identity, species, breed appearance, coat, markings and body proportions. Never swap these roles. Never turn the product image itself into the pet or copy an animal printed on packaging as the actor.\n` +
        `Preserve the product's exact SKU, category, silhouette, width-to-height ratio, dimensions, colors, materials, texture, construction, openings, straps, buckles, fasteners, logo, printed text, pattern and every visible detail. Do not substitute a similar accessory, change its size or color, invent parts, remove parts, mirror it, stretch it, redesign it or change its intended function. Keep it recognizable and unobstructed in every scene.\n` +
        `PET IDENTITY, ANATOMY & SAFETY LOCK:\nUse one consistent pet unless the reference clearly contains multiple pets. Preserve the correct species and body proportions. The pet must have exactly four natural legs, the correct number of paws, one head, two natural ears and one tail appropriate to that animal; never create extra legs, paws, tails, ears, heads or fused anatomy. Human interaction is limited to at most two real hands entering from off-screen; never show a human face. All actions must be gentle, voluntary, non-restrictive and safe. No choking, pulling, frightening, forcing, throwing, unsafe food, dangerous height or misuse of the product.` : `ABSOLUTE HARD PRODUCT LOCK — HIGHEST PRIORITY:\n` +
        `The attached PRODUCT REFERENCE image is immutable ground truth and the only source of truth for the product. Treat it as an image-conditioned asset, not as a text description: if image-conditioned compositing/cutout is available, it is mandatory. Use the exact product pixels, cutout, label texture, logo texture and packaging appearance from that reference; do not redraw or reconstruct the product from memory or from the prompt. The product may remain front-facing and rigid while the camera, hand, table and background move. Preserve its exact SKU, 3D silhouette, outer contour, width-to-height-to-depth aspect ratio, package shape, curvature, corners, cap/lid/spout/handle/base geometry, material, logo, brand name, label layout, printed text positions, icons, colors, patterns and visible details. Do not replace it with a similar product and do not redesign, beautify, stretch, elongate, squash, inflate, shrink, slim, widen, bend, melt, mirror or morph it.\n` +
        `ZERO-HALLUCINATION DETAIL & USAGE FIDELITY LOCK: Reproduce ONLY the exact parts, seams, closures, buttons, straps, prints and accessories visibly present in the PRODUCT REFERENCE. NEVER invent, add or hallucinate extra buttons, extra caps, extra handles, straps, zippers, decorative lines, fake text, stickers or unshown accessories. Do NOT rotate to unseen back/bottom sides and invent unshown graphics; keep the product oriented within a 25-35 degree front/3-4 angle so it stays faithful to the reference. If any detail or mechanism is unclear in the reference, do NOT guess or invent it—keep the product simple as shown and use clean holding, placement or front close-up shots instead. All handling and usage actions must strictly follow authentic, complete real-world usage with reasonable dosage (e.g., for cleaners/liquids, dispense a modest amount and complete the real scrub/brush/wipe/rinse action—never dump the whole bottle unnaturally).\n` +
        `Treat every product unit as one rigid object with locked 3D geometry. Rigid-body movement of the whole product, box or group is REQUIRED and allowed; deformation of the product shape is strictly forbidden. When hands touch, grip or hold the product, the hands must adapt to the product's rigid shape and true size—never deform or reshape the product to fit the hand. Keep the main label readable and avoid heavy motion blur or long occlusion of the branding.\n` +
    `For multiple units, create exact clones of the SAME locked reference asset; never generate variations. Before accepting EVERY FRAME and EVERY COMPONENT CLIP, compare the visible product against the attached reference at pixel/layout level: outer contour, bounding-box width/height ratio, relative height of body/shoulder/neck/cap, label boundaries, logo position, printed words, colors and all visible marks must match. If any comparison fails, discard and regenerate that clip before stitching. Never include a mismatched, hallucinated, text-redrawn or shape-warped clip in the final stitch. When uncertain, keep the original front-facing reference cutout unchanged and animate only camera/hand/background.`;
    const universalAssetLock = fashionTryOn
      ? `UNIVERSAL OUTFIT REFERENCE LOCK — applies to every fashion clip and frame: use the attached outfit image as immutable visual ground truth. Preserve the exact garment pixels/design, complete set, silhouette, width-to-height proportions, hem length, fabric, colors, seams, logo and text. Never substitute, redraw, stretch, slim, lengthen, shorten, recolor or morph any garment. Compare every frame and reject any clip that differs from the outfit reference.`
      : `UNIVERSAL PRODUCT REFERENCE LOCK — applies to every video type and every component clip: the assigned product reference image is immutable ground truth. Use the exact image-conditioned product asset/cutout whenever available, not a text-based redraw. Preserve the exact outer contour, bounding-box aspect ratio, body/shoulder/neck/cap proportions, material, color, logo, label boundaries, printed text and every visible mark. Do not substitute a similar SKU, invent details, change scale or distort geometry. Compare every frame to the reference; if one visible product detail differs, discard and regenerate the clip before stitching. Keep the product front-facing and rigid while only the camera, hands or background move.`;
    const motionPlan = fashionTryOn ? `MANDATORY FASHION VIDEO MOTION — DO NOT MAKE AN ANIMATED STILL:\n` +
      `Create a genuinely filmed full-body fashion video, not one generated still with zoom, pan, parallax wobble or camera shake. The model must perform continuous, anatomically natural movement while the new outfit remains temporally consistent and visibly reacts to the body.\n` +
      `JOB-SPECIFIC CHOREOGRAPHY ${variationIndex + 1}/${fashionVariationCount} — DO NOT SUBSTITUTE OR REUSE ANOTHER JOB'S MOTION:\n${fashionVariation}\n` +
      `Required timeline for the final ${seconds}-second video:\n` +
      `• 0–${phase1}s — Show the complete model from head to toe wearing the NEW outfit. The model takes a natural step into position and lightly adjusts a sleeve, collar, waist or hem so the garment visibly moves and drapes.\n` +
      `• ${phase1}–${phase2}s — The model turns the whole body 30–45 degrees to present the front and side fit. Arms and hands move naturally and never hide the outfit for long.\n` +
      `• ${phase2}–${phase3}s — The model walks at least two clear steps while the camera smoothly tracks laterally, creating obvious perspective change and realistic fabric motion.\n` +
      `• ${phase3}–${seconds}s — The model turns back toward camera, changes pose and settles into a final full-body hero stance only at the end.\n` +
      `The model's body, arms, legs, hair and every garment piece must all show coherent motion. Show a visible pose, position or viewing-angle change every 1–2 seconds. Across separate clips, avoid reusing the exact same pose, camera angle or action; vary the walk direction, hand gesture, framing and background while preserving the identical complete outfit. No frozen section longer than 0.5 seconds, no repeated frames, no slideshow, no loop, no nearly-static output and no random shaking.` : productUsage ? `MANDATORY PRODUCT USAGE DEMONSTRATION — NO SPOKEN INTRODUCTION:\n` +
        `Create a genuinely filmed, natural lifestyle video showing the user directly holding, handling and using the exact locked product in real everyday situations. Do NOT have the person talk to the camera to introduce or pitch the product, do NOT generate lip-synced sales dialogue, and do NOT add spoken voiceover or text subtitles.\n` +
        `BRIGHT & CLEAN LIGHTING: Shoot every scene and camera angle in bright, clean, well-lit natural daylight or crisp soft key lighting so all product colors, textures and details stay sharp and clearly visible. Never make scenes dark, muddy, dim or backlit.\n` +
        `ASIAN APPEARANCE: If a CHARACTER REFERENCE is attached, preserve that exact person; otherwise, the user appearing in the video must be a natural East Asian / Vietnamese person with Asian facial features and natural dark hair.\n` +
        `Follow EVERY scene timing, visual setting, practical usage action and distinct camera angle in the approved script exactly (produce all requested scenes as crisp, fast-paced multi-angle cuts: wide establishing, medium shot, close-up hand interaction, dedicated product detail/macro shot, 3/4 angle, top-down detail, final product hero shot — never repeat the exact same camera framing in consecutive clips).\n` +
        `MAXIMIZE PRODUCT PRESENCE: Keep the locked product clearly visible, sharply focused and prominent in the foreground or center for 90-100% of the video across all scenes, including multiple dedicated close-up product shots.\n` +
        `At every camera angle and during every hand interaction, the product must remain a 100% rigid object with its exact 3D silhouette, aspect ratio, cap/handle geometry, real parts and proportions locked to the PRODUCT REFERENCE, with ZERO invented details and ONLY authentic usage matching the real product. Keep the person's identity, clothing and background continuity consistent across every clip. Preserve exactly two arms, two hands and ten fingers. Reject and regenerate any component clip with a warped/morphed product shape, invented extra parts, wrong product usage, dark lighting, changed proportions, missing/hidden product, different person, broken anatomy or talking-head presentation before final stitching.` : talkingAd ? `MANDATORY TALKING AD PERFORMANCE & AUDIO:\n` +
          `Create a genuinely filmed advertisement with one consistent on-camera presenter speaking the exact approved Vietnamese dialogue from the USER SCENE. The presenter must visibly articulate every line with accurate lip synchronization, natural breathing, facial expression and purposeful hand movement. Keep the mouth unobstructed while speaking. Preserve the same voice, accent, pitch, volume, presenter identity, clothing and background continuity across every component clip.\n` +
          `Follow the scene timings, dialogue and camera directions in the approved script exactly. The product must be physically shown or demonstrated while it is discussed, without covering the presenter's mouth. Use clean Vietnamese speech, no omitted words, no invented claims, no overlapping dialogue, no robotic voice, no distorted audio and no music louder than speech. The total spoken dialogue must fit the ${seconds}-second runtime at approximately 3.2 Vietnamese words per second (about ${Math.max(18, Math.floor(seconds * 3.2))} words maximum). Read the COMPLETE approved dialogue verbatim; if it exceeds that budget, compress it BEFORE speaking by removing filler/repetition, replacing long phrases with shorter equivalent words and merging sentences while preserving the exact product name, function, usage, benefit and CTA. Never change the meaning, invent claims, omit the key benefit, randomly skip the middle of a sentence or carry unfinished speech into the next clip.\n` +
          `This must be real motion, not a still image with zoom or camera shake. The presenter changes gesture, product position or body pose in every scene; the camera also changes framing according to the script. Preserve exactly two arms, two hands and ten fingers. Reject and regenerate any component clip with a different face, different voice, incorrect product, broken anatomy, missing dialogue or visibly wrong lip synchronization before final stitching.` : petAccessory ? `MANDATORY PET PRODUCT CLASSIFICATION & ADAPTIVE DEMONSTRATION:\n` +
            `First inspect the PRODUCT REFERENCE and silently classify it as exactly one of: wearable clothing/harness/collar; walking accessory; toy/interactive item; feeding/drinking item; bed/comfort item; grooming item; travel/carrier item; hygiene/cleaning item; or other pet accessory. Use only actions that match the product's real visible construction and intended function. Do not make a pet wear a bowl, eat a toy, climb into clothing, or otherwise misuse an uncertain product. If uncertain, demonstrate gentle inspection and human-hand operation without inventing a function.\n` +
            `ROTATING COMEDY CHOREOGRAPHY ${petVariationIndex + 1}/${petVariationCount} — UNIQUE TO THIS JOB:\n${petVariation}\n` +
            `Required timeline for the final ${seconds}-second video:\n` +
            `• 0–${phase1}s — Immediate visual hook: the pet notices the exact product and makes a clear curious reaction while the complete product is visible.\n` +
            `• ${phase1}–${phase2}s — Reveal and demonstrate the primary real function. For wearables, show it already fitted safely and then movement; for toys, show active play; for feeding, show approach and safe use; for beds, show circling and settling; for grooming, show one gentle pass; for travel items, show safe entry/positioning; for hygiene, show the intended area without distress.\n` +
            `• ${phase2}–${phase3}s — Show a second useful angle or feature while the pet changes position and the camera tracks or arcs clearly.\n` +
            `• ${phase3}–${seconds}s — Deliver the selected harmless comedy beat, then finish with both the exact product and pet clearly visible in a stable hero shot.\n` +
            `The pet must make clear physical movements such as walking, turning, sniffing, reaching, playing, sitting or settling. The product must also move or be used according to its function, and the camera viewpoint must visibly change. No frozen section longer than 0.5 seconds, no still-image zoom, slideshow, repeated frames, loop, random shake, morphing pet or disappearing product. Generate a different action pattern from other jobs even when the product category is similar.\n` +
            `SILENT OUTPUT:\nThe final MP4 must contain NO music, NO voice, NO sound effects and NO audio track. Communicate the joke and product benefit through action only.` : `MANDATORY REAL VIDEO MOTION — DO NOT MAKE AN ANIMATED STILL:\n` +
            `This must be a genuinely filmed-looking moving scene. Do NOT first create one still image and apply only a subtle Ken Burns zoom, tiny pan, parallax wobble, breathing effect or camera shake. Do NOT hold the same composition for the whole clip. A viewer must see clear physical action and a clearly changing viewpoint without comparing individual frames.\n` +
            `Required timeline for the final ${seconds}-second video:\n` +
            `• 0–${phase1}s — Establish the complete scene, then the hand visibly enters/repositions and securely grips the handle or product. The hand and foreground object must travel a noticeable distance.\n` +
            `• ${phase1}–${phase2}s — Perform the main action from the user's scene: visibly lift, carry, present, open, turn or rotate the whole rigid product/container by approximately 25–45 degrees. This is continuous object motion, not a still frame.\n` +
            `• ${phase2}–${phase3}s — Continue the action while the camera makes a smooth 10–20 degree lateral orbit or tracking move, producing obvious foreground/background parallax and revealing a genuinely different angle.\n` +
            `• ${phase3}–${seconds}s — Move into a final hero angle with a deliberate small push-in and let the hand/object settle naturally only during the final moment.\n` +
    `At least three elements must move independently: (1) hand/arm, (2) rigid product or its container as a whole, and (3) camera/background perspective. Show visible position or angle change every 1–2 seconds. No frozen section longer than 0.5 seconds, no repeated frames, no slideshow, no loop and no nearly-static output. Natural secondary motion and realistic contact physics are required. The motion must remain smooth and purposeful; do not use random shaking.`;
    const presenterPrivacy = acrylicBoxScene ? `ABSOLUTE PRESENTER PRIVACY LOCK — NEVER REVEAL THE FACE:\n` +
      `The person holding the acrylic/mica box is an anonymous presenter. Frame that person from the neck or shoulders downward only. The presenter's complete face, eyes, nose, mouth and identifying facial features must remain outside the frame for the entire video. Do not tilt, pan, orbit, zoom out or cut to any angle that reveals the face. Do not reveal the face in mirrors, glass, polished shelves, acrylic reflections, shadows or background screens. If camera or hand motion risks exposing the face, crop lower and keep only the hand, forearm, torso or shoulder visible. This privacy lock overrides every scene, composition and motion instruction.` : "";
    const consistencyRule = universalAssetLock + "\n" + (factoryReview
      ? "FACTORY REVIEW OVERRIDE: Đây là video Công Xưởng Review, bắt buộc có reviewer nói tiếng Việt trực tiếp và phải đọc đủ lời thoại review đã có trong USER SCENE. Không được biến lời thoại thành chữ trên màn hình hoặc bỏ phần giữa. Nếu lời thoại dài, đọc nhanh hơn nhưng vẫn phải hoàn tất câu trong thời lượng. Mở bằng góc wide 24mm thật rộng thấy dây chuyền, trần xưởng và công nhân; reviewer chỉ chiếm 20–30% khung hình. Sau đó chuyển medium và close-up sản phẩm. Không được biến thành video gia dụng trong nhà, không dùng bối cảnh bàn mica/cửa hàng, không trả về ảnh tĩnh."
      : "") + "\n" + (fashionTryOn
      ? "The user scene controls the setting and performance but never authorizes changing the preserved person or the locked new outfit. Preserve realistic lighting, anatomy, garment fit, temporal consistency and no wardrobe flicker."
      : petAccessory
        ? "The user scene controls style and setting but never authorizes changing the locked pet accessory, pet identity, product function, anatomy or safety rules. Preserve temporal consistency, natural animal behavior and no flicker."
        : productUsage
          ? "The approved script controls the setting, usage actions and camera framing, without spoken introduction or sales dialogue. Preserve the locked product, character identity, natural hand interaction and temporal continuity."
          : talkingAd
            ? "The approved script controls dialogue and performance but never authorizes changing the locked product, presenter identity or voice. Preserve intelligible Vietnamese speech, lip synchronization, consistent volume and temporal continuity."
            : "The scene description controls the setting and action but never authorizes changing the locked product. Preserve realistic lighting, stable product geometry, smooth temporal continuity and no flicker.");
    if (productUsage) {
      const rawPrompt = String(job.prompt || "")
        .replace(/\[[A-Z0-9_\u00C0-\u1EF9\s—–\-:&/,()]{4,140}\]\s*\n?/g, "")
        .trim();
      const actionMatches = [...rawPrompt.matchAll(/Hành động(?:\s+sử dụng)?:\s*([^\n.]+)/gi)]
        .map(m => m[1].trim())
        .filter(Boolean);
      const visiblePartsMatch = rawPrompt.match(/bộ phận thật nhìn thấy trong ảnh\s*\(([^)]+)\)/i)
        || rawPrompt.match(/BỘ PHẬN THẬT NHÌN THẤY TRONG ẢNH:\s*([^\n(]+)/i);
      const usageProtocolMatch = rawPrompt.match(/quy trình ngoài đời\s*\(([^)]+)\)/i)
        || rawPrompt.match(/QUY TRÌNH SỬ DỤNG ĐÚNG NGOÀI ĐỜI THỰC:\s*([^\n.]+)/i);
      let actionSummary = "";
      if (actionMatches.length) {
        for (const act of actionMatches) {
          const next = actionSummary ? `${actionSummary}, rồi ${act}` : act;
          if (next.length > 340 && actionSummary) break;
          actionSummary = next;
        }
      } else {
        actionSummary = rawPrompt.replace(/\s+/g, " ").slice(0, 280).replace(/\s+\S*$/, "");
      }
      actionSummary = actionSummary.replace(/[,;\s]+$/, "");
      const characterLine = job.characterImage
        ? "giữ nguyên nhân vật trong ảnh"
        : "người Châu Á tự nhiên";
      const partsLock = visiblePartsMatch
        ? ` (${visiblePartsMatch[1].trim()})`
        : "";
      const usageHint = usageProtocolMatch
        ? ` theo đúng cách dùng (${usageProtocolMatch[1].trim().slice(0, 120)})`
        : "";
      const durationNote = seconds > 10
        ? ` Vì mỗi clip đơn thường chỉ dài 5–10 giây, hãy tự tạo đủ các đoạn nối tiếp nhau trong cùng một lượt này, kiểm tra từng khung hình không sai trình tự hay lệch sản phẩm rồi dùng ffmpeg ghép lại thành đúng một file video MP4 hoàn chỉnh dài ${seconds} giây (chỉ trả về file cuối đủ ${seconds} giây, không dừng giữa chừng).`
        : "";
      return `Làm cho mình video ${seconds} giây, khổ dọc ${aspect}, quay sáng sủa tự nhiên trong không gian sáng sủa với ${characterLine}, không lời thoại. ` +
        `Giữ giống nguyên 100% hình dáng, màu sắc, số lượng và chi tiết thật của sản phẩm trong ảnh${partsLock}; Tuyệt đối không nhân đôi sản phẩm, không tự thêm đồ vật khác cùng loại vào cảnh, không tự thêm chi tiết lạ hay làm biến dạng sản phẩm, cho sản phẩm hiện rõ ở nhiều góc cận và toàn cảnh${usageHint}. ` +
        `Chỉ quay đúng tác dụng và thao tác sử dụng thật của sản phẩm (nếu phần nào không rõ cách dùng thì chỉ quay xung quanh sản phẩm, không bịa cảnh vô lý): ${actionSummary}.${durationNote}`;
    }
    return `Please create a brand-new ${seconds}-second ${aspect} video (${resolution}) from the attached images now (ref: ${requestToken}). Do not reuse, reattach, copy, reference, or return any video/artifact from an earlier chat or previous run, even when the product and prompt look identical.\n\n${hardProductLock}\n\n${presenterPrivacy ? `${presenterPrivacy}\n\n` : ""}${motionPlan}\n\nCreate one complete ${seconds}-second video (aspect ratio ${aspect}, exact total duration ${seconds}s, resolution ${resolution}, photorealistic, high detail).${identity}\n\nUser scene to apply while obeying the reference and motion rules above:\n${job.prompt}\n\n${consistencyRule}${stitching}\n\nPlease use Muse video generation immediately to produce and attach the final playable MP4 for ref ${requestToken} right now—do not stop after creating a still image, preview, plan or text-only reply.`;
  }

  imageItem(filePath, role) {
    const ext = path.extname(filePath).toLowerCase();
    const mime = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
    return { filePath: path.resolve(filePath), mime, name: path.basename(filePath), role };
  }

  async composerState(client, attempts = 3) {
    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        return await client.evaluate(String.raw`(()=>{
          const visible=e=>{if(!e)return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0};
          const box=document.querySelector('[data-hatch-composer-chrome="true"]')||document.querySelector('footer');
          if(!box)return {ready:false,count:0,hasAttachment:false,uploading:false,chars:0,hasSend:false};
          const text=box.innerText||'';
          const uploading=/uploading|đang tải|đang tải lên|processing attachment/i.test(text);
          const images=[...box.querySelectorAll('img')].filter(img=>visible(img)&&img.src&&!img.getAttribute('aria-hidden')&&(img.complete||img.naturalWidth>0)&&img.getBoundingClientRect().width>=24&&img.getBoundingClientRect().height>=24);
          const removes=[...box.querySelectorAll('button[aria-label*="Remove" i],button[aria-label*="xóa" i],[data-testid*="remove" i]')].filter(visible);
          const cards=[...box.querySelectorAll('[data-testid*="attachment" i],[data-testid*="upload-preview" i],[class*="attachment" i]')].filter(visible);
          const count=Math.max(images.length,removes.length);
          const input=box.querySelector('textarea[aria-label="Message"],textarea[placeholder="Message"],[data-hatch-composer-prehydration-input="true"],textarea');
          const send=box.querySelector('[data-testid="hatch-composer-send-button"],button[aria-label="Send"],button[aria-label*="send" i],button[aria-label*="gửi" i]');
          return {ready:!!input,count,hasAttachment:count>0||cards.length>0,uploading,chars:(input?.value||'').trim().length,hasSend:!!(send&&!send.disabled)};
        })()`);
      } catch (error) {
        lastError = error;
        if (!isTransientCdpError(error) || attempt >= attempts) throw error;
        await client.recover().catch(() => { });
        await delay(1000 * attempt);
      }
    }
    throw lastError;
  }

  async attachImages(client, fileItems, options = {}) {
    if (!fileItems.length) return;
    const files = fileItems.map((item) => item.filePath || item.path).filter(Boolean);
    if (!options.silent) {
      await client.send("Page.bringToFront").catch(() => { });
    }
    await client.send("DOM.enable").catch(() => { });
    await client.send("Page.setInterceptFileChooserDialog", { enabled: true });

    let chooserBackendNodeId = null;
    const chooserPromise = client.once("Page.fileChooserOpened", 8000).then((c) => c?.backendNodeId).catch(() => null);

    const clicked = await client.evaluate(`(()=>{
      const box = document.querySelector('[data-hatch-composer-chrome="true"]') || document.querySelector('footer') || document;
      let button = box?.querySelector('button[aria-label="Attach file"],button[aria-label*="attach" i],button[aria-label*="đính kèm" i],button[aria-label*="Tải lên" i],button[aria-label*="upload" i],button[data-testid*="attach" i],button[data-testid*="upload" i]');
      if (!button) {
        const buttons = [...(box?.querySelectorAll('button') || [])];
        button = buttons.find(b => {
          const label = (b.getAttribute('aria-label') || b.title || b.innerText || '').toLowerCase();
          return !/send|gửi|stop|dừng|mic/i.test(label);
        });
      }
      if (!button) return false;
      button.click();
      return true;
    })()`);
    if (!clicked) throw new Error("Không tìm thấy nút đính kèm cạnh ô Message");

    chooserBackendNodeId = await chooserPromise;

    if (!chooserBackendNodeId) {
      try {
        const root = await client.send("DOM.getDocument");
        const node = await client.send("DOM.querySelector", { nodeId: root.root.nodeId, selector: 'input[type="file"]' });
        if (node?.nodeId) {
          const desc = await client.send("DOM.describeNode", { nodeId: node.nodeId });
          chooserBackendNodeId = desc.node?.backendNodeId;
        }
      } catch (e) { }
    }

    if (!chooserBackendNodeId) {
      await client.send("Page.setInterceptFileChooserDialog", { enabled: false }).catch(() => { });
      throw new Error("Muse không mở hộp chọn ảnh");
    }

    await client.send("DOM.setFileInputFiles", { backendNodeId: chooserBackendNodeId, files });
    await client.send("Page.setInterceptFileChooserDialog", { enabled: false }).catch(() => { });

    for (let i = 0; i < 100; i++) {
      const ready = await this.composerState(client);
      const enough = fileItems.length === 1 ? ready.hasAttachment : ready.count >= fileItems.length;
      if (enough && !ready.uploading) {
        await delay(250);
        return;
      }
      await delay(250);
    }
    throw new Error("Muse chưa hiển thị đầy đủ ảnh tham chiếu trong ô Message; prompt chưa được gửi");
  }

  async sendPrompt(client, prompt, fileItems = []) {
    let last = { chars: 0 };
    for (let attempt = 1; attempt <= 3; attempt++) {
      const prepared = await client.evaluate(`(()=>{
        const input=document.querySelector('textarea[aria-label="Message"],textarea[placeholder="Message"],[data-hatch-composer-prehydration-input="true"],textarea');
        if(!input)return {ok:false,err:'Không tìm thấy đúng textarea Message của Muse'};
        input.focus();
        try {
          const setter=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input),'value')?.set;
          if(setter)setter.call(input,${JSON.stringify(prompt)});
          else input.value=${JSON.stringify(prompt)};
          input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:${JSON.stringify(prompt)}}));
          input.dispatchEvent(new Event('change',{bubbles:true}));
        }catch(e){}
        return {ok:true,valLen:(input.value||'').length};
      })()`);
      if (!prepared?.ok) throw new Error(prepared?.err || "Không chuẩn bị được ô prompt");

      if ((prepared.valLen || 0) < 10) {
        await client.evaluate(`(()=>{const input=document.querySelector('textarea[aria-label="Message"],textarea[placeholder="Message"]');if(input){input.focus();input.select();}})()`);
        await client.send("Input.insertText", { text: prompt });
      }
      await delay(200);

      last = await this.composerState(client);
      const requiredAttachments = fileItems.length;
      const enoughAttachments = requiredAttachments === 0 || (requiredAttachments === 1 ? last.hasAttachment : last.count >= requiredAttachments);
      if (!enoughAttachments || last.uploading) {
        const error = new Error(`Chưa xác nhận đủ ${requiredAttachments} ảnh trong ô Message; tuyệt đối chưa gửi prompt`);
        error.code = "MUSE_ATTACHMENT_MISSING";
        throw error;
      }

      if (last?.chars >= 10 && !last?.hasSend) {
        await client.send("Page.bringToFront").catch(() => { });
        await client.evaluate(`(()=>{
          const input=document.querySelector('textarea[aria-label="Message"],textarea[placeholder="Message"],textarea');
          if(!input)return;
          input.focus();
          input.select();
          try { document.execCommand('selectAll', false); document.execCommand('insertText', false, ${JSON.stringify(prompt)}); } catch(e){}
        })()`);
        await delay(250);
        last = await this.composerState(client);
        if (!last?.hasSend) {
          await client.evaluate(`(()=>{const input=document.querySelector('textarea[aria-label="Message"],textarea[placeholder="Message"],textarea');if(input){input.focus();input.select();}})()`);
          await client.send("Input.insertText", { text: prompt });
          await delay(300);
          last = await this.composerState(client);
        }
      }

      if (last?.chars >= 10 && last?.hasSend) {
        const clicked = await client.evaluate(`(()=>{
          const send=document.querySelector('[data-testid="hatch-composer-send-button"],button[aria-label="Send"],button[aria-label*="send" i],button[aria-label*="gửi" i]');
          if(!send||send.disabled)return false;
          send.click();
          return true;
        })()`);
        if (clicked) {
          for (let i = 0; i < 20; i++) {
            await delay(200);
            const sent = await client.evaluate(`(()=>{const box=document.querySelector('[data-hatch-composer-chrome="true"]')||document.querySelector('footer');const input=box?.querySelector('textarea[aria-label="Message"],textarea[placeholder="Message"],textarea');const stop=document.querySelector('[data-testid="hatch-composer-stop-button"],button[aria-label*="Stop" i],button[aria-label*="Dừng" i]');return (input&&(input.value||'').trim().length===0)||!!stop;})()`);
            if (sent) {
              await delay(300);
              return;
            }
          }
          // The click has already happened. Do not retry and risk sending a
          // duplicate request; continue to the media watcher instead.
          return;
        }
      } else if (last?.chars >= 10) {
        await client.evaluate(`(()=>{const input=document.querySelector('textarea[aria-label="Message"],textarea[placeholder="Message"],textarea');if(input)input.focus();})()`);
        await client.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
        await client.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
        await delay(500);
        const sent = await client.evaluate(`(()=>{const input=document.querySelector('textarea[aria-label="Message"],textarea[placeholder="Message"],textarea');const stop=document.querySelector('[data-testid="hatch-composer-stop-button"],button[aria-label*="Stop" i],button[aria-label*="Dừng" i]');return (input&&(input.value||'').trim().length===0)||!!stop;})()`);
        if (sent) return;
      }
      await delay(400);
    }
    throw new Error(`Composer chưa sẵn sàng: prompt ${last?.chars || 0} ký tự`);
  }

  async agentState(client, options = {}) {
    const attempts = Math.max(1, Number(options.attempts) || 2);
    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        return await client.evaluate(`(()=>{
          const root=document.querySelector('main')||document.querySelector('[role="main"]')||document.body||document.documentElement;
          if(!root) return {media:[],busy:false,status:"",tail:"",domNotReady:true};
          const media=[];const seen=new Set();
          const add=(src,type,duration=0,name='',ready=true)=>{if(!src||seen.has(src))return;seen.add(src);media.push({src,type,duration,name,ready})};
          [...root.querySelectorAll('video:not([data-hatch-media-owner="avatar-layer"])')].forEach(v=>add(v.currentSrc||v.src||v.querySelector('source')?.src||'','video',Number.isFinite(v.duration)?v.duration:0,v.getAttribute('aria-label')||'',v.readyState>=2||Number.isFinite(v.duration)&&v.duration>0));
          [...root.querySelectorAll('[data-hatch-video-src]')].forEach(el=>add(el.getAttribute('data-hatch-video-src')||'','video',0,el.getAttribute('aria-label')||'',true));
          [...root.querySelectorAll('a[href],source[src]')].forEach(el=>{const src=el.href||el.src||'';const lower=src.toLowerCase();const clean=lower.split('?')[0].split('#')[0];if(clean.endsWith('.mp4')||clean.endsWith('.webm')||lower.includes('video')||lower.includes('deliverable')||lower.includes('artifact'))add(src,'video',0,el.textContent||'',true)});
          [...root.querySelectorAll('[data-testid="hatch-chat-attachment-presentation-image"]')].forEach(card=>{const img=card.querySelector('img:not([aria-hidden="true"])');add(img&&(img.currentSrc||img.src)||'','image',0,img?.alt||'',true)});
          const composer=document.querySelector('[data-hatch-composer-chrome="true"]');
          const busy=!!composer?.querySelector('[data-testid="hatch-composer-stop-button"],button[aria-label*="Stop" i],button[aria-label*="Dừng" i],[role="progressbar"],[data-testid*="loading" i]');
          const chatText=(root.innerText||'').trim();
          return {media,busy,status:chatText.slice(-500),tail:chatText.slice(-1800)};
        })()`);
      } catch (error) {
        lastError = error;
        if (!isTransientCdpError(error) || attempt >= attempts) throw error;
        options.onTransient?.(error, attempt);
        await client.recover().catch(() => { });
        await delay(1500 * attempt);
      }
    }
    throw lastError;
  }

  /**
   * Sends a text + image chat prompt to Muse without generating video/media
   * and returns the assistant's text reply. Used as a fallback when Gemini hits quota.
   */
  async askTextWithImages(prompt, fileItems = [], options = {}) {
    return this._withSendLock(async () => {
      const signal = options.signal || null;
      if (signal?.aborted) {
        const err = new Error("Đã dừng đối chiếu theo yêu cầu.");
        err.code = "VERIFY_CANCELLED";
        throw err;
      }
      const client = await this.openFreshThread();
      try {
        if (signal?.aborted) {
          const err = new Error("Đã dừng đối chiếu theo yêu cầu.");
          err.code = "VERIFY_CANCELLED";
          throw err;
        }
        const silent = options.silent !== false;
        if (fileItems.length) {
          await this.attachImages(client, fileItems, { silent });
        }
        const before = await this.agentState(client).catch(() => ({ tail: "" }));
        const beforeTail = String(before?.tail || "");
        await this.sendPrompt(client, prompt, fileItems);
        const timeoutMs = Math.max(15000, Number(options.timeoutMs) || 90000);
        const deadline = Date.now() + timeoutMs;
        const marker = String(options.marker || "");
        let lastReply = "";
        let stableCount = 0;
        await delay(1500);
        while (Date.now() < deadline) {
          if (signal?.aborted) {
            const err = new Error("Đã dừng đối chiếu theo yêu cầu.");
            err.code = "VERIFY_CANCELLED";
            throw err;
          }
          const state = await this.agentState(client).catch(() => null);
          const tail = String(state?.tail || "");
          let reply = tail;
          if (marker) {
            const idx = tail.lastIndexOf(marker);
            reply = idx >= 0 ? tail.slice(idx + marker.length) : "";
          } else if (tail.length > beforeTail.length) {
            reply = tail.slice(beforeTail.length);
          }
          reply = reply.trim();
          if (!state?.busy && reply.length > 2 && tail !== beforeTail) {
            if (reply === lastReply) {
              stableCount++;
              if (stableCount >= 2 || /\{[\s\S]*\}/.test(reply)) {
                return reply;
              }
            } else {
              lastReply = reply;
              stableCount = 0;
            }
          }
          await delay(900);
        }
        if (lastReply) return lastReply;
        throw new Error("Muse không phản hồi kịp thời gian chờ.");
      } finally {
        if (client?.targetId) {
          await httpJson(`http://127.0.0.1:${this.port}/json/close/${client.targetId}`, 3000).catch(() => { });
        }
        try { client?.close?.(); } catch { }
      }
    });
  }

  async waitForMedia(client, type, baseline, timeoutMs, onProgress, range, control = {}) {
    const started = Date.now();
    let candidate = null;
    let stable = 0;
    let transientFailures = 0;
    let stillImageCorrectionSent = false;
    const confirmationState = control.confirmationState || { sent: false };
    let lastConfirmationAt = 0;
    let continuationRetries = 0;
    let lastWakeupAt = 0;
    const imageBaseline = control.imageBaseline instanceof Set ? control.imageBaseline : new Set();
    while (Date.now() - started < timeoutMs) {
      if (control.isCancelled?.()) { const error = new Error("Đã dừng theo yêu cầu"); error.code = "MUSE_STOPPED"; throw error; }
      await control.waitIfPaused?.();
      let state;
      try {
        state = await this.agentState(client, { attempts: 2 });
        transientFailures = 0;
      } catch (error) {
        if (!isTransientCdpError(error)) throw error;
        transientFailures += 1;
        const elapsed = (Date.now() - started) / timeoutMs;
        const progress = Math.round(range[0] + (range[1] - range[0]) * Math.min(.92, elapsed));
        onProgress(progress, `Muse vẫn đang xử lý · đang nối lại Chrome (lần ${transientFailures})`);
        await client.recover().catch(() => { });
        await delay(Math.min(10000, 2000 * transientFailures));
        continue;
      }
      if (/about what\?|make a space|create a space|topic in a sentence/i.test(state.tail)) throw new Error("Muse mở nhầm chế độ Space; hãy chạy lại luồng trong Side chat mới");
      const explicitVideoLimit = /(?:video (?:generation )?limit|video quota|hạn mức tạo video|giới hạn tạo video)[^\n]{0,160}(?:reset|đã chạm|đã đạt|hết)|(?:reset|đặt lại)[^\n]{0,100}(?:video limit|hạn mức video)|out of video credits/i.test(state.tail);
      const outOfCredits = /out of credits|hết lượt|hết credit|đạt giới hạn|额度不足|积分不足/i.test(state.tail);
      const fresh = state.media.filter((item) => item.type === type && !baseline.has(item.src));
      if ((explicitVideoLimit || outOfCredits) && !fresh.length && !state.busy) {
        if (explicitVideoLimit) throw new Error("Tài khoản Muse đã chạm giới hạn tạo video; Muse chưa thể render MP4. Hãy đợi hạn mức video reset hoặc đổi tài khoản Muse.");
        throw new Error("Tài khoản Muse đã hết lượt/credit");
      }
      if (fresh.length) {
        candidate = Object.assign({}, fresh[fresh.length - 1], { accountLimited: explicitVideoLimit || outOfCredits });
        stable += 1;
        const expectedSeconds = Math.max(0, Number(control.expectedSeconds) || 0);
        const hasExpectedDuration = expectedSeconds > 0 && Number(candidate.duration) >= expectedSeconds - 0.75;
        const looksFinal = /final|stitched|complete|hoàn chỉnh/i.test(candidate.name || "");
        const museReportedComplete = /video hoàn chỉnh của bạn đây|đã tạo xong video|video đã hoàn thành|video hoàn tất|video.*đã sẵn sàng|đã sẵn sàng cho bạn/i.test(state.tail || "");
        if (hasExpectedDuration || looksFinal || museReportedComplete || (!state.busy && stable >= 1)) return candidate;
      } else {
        stable = 0;
        if (type === "video" && !state.busy && (Date.now() - lastWakeupAt) > 10000 &&
            /đã sẵn sàng|hoàn chỉnh|hoàn tất|video.*ready|0:[1-5]\d/i.test(state.tail || "")) {
          lastWakeupAt = Date.now();
          await client.send("Page.bringToFront").catch(() => {});
          await client.evaluate(`(() => {
            const root = document.querySelector('main') || document.querySelector('[role="main"]') || document.body;
            if (!root) return;
            const cards = Array.from(root.querySelectorAll('video, [data-testid*="video" i], [data-testid*="attachment" i]'));
            const target = cards.at(-1);
            if (target) {
              target.scrollIntoView({ block: 'center' });
              if (target.tagName !== 'VIDEO') target.click();
            }
          })()`).catch(() => {});
          await delay(1000);
          continue;
        }
        const freshImages = state.media.filter((item) => item.type === "image" && !imageBaseline.has(item.src));
        if (type === "video" && freshImages.length && !state.busy && !stillImageCorrectionSent) {
          freshImages.forEach((item) => imageBaseline.add(item.src));
          stillImageCorrectionSent = true;
          onProgress(Math.max(range[0], 20), "Muse mới trả ảnh tĩnh · đang yêu cầu chuyển ngay sang tạo video");
          const correction = this.isProductUsage(control.job || {})
            ? `Ảnh trên mới chỉ là khung hình tĩnh, chưa phải video. Hãy dùng ngay công cụ tạo video để dựng đủ các cảnh chuyển động thật theo yêu cầu vừa rồi, giữ giống 100% phom dáng 3D, tỷ lệ, màu sắc, nắp/quai/nhãn chữ và bộ phận thật từ ảnh sản phẩm gốc (tuyệt đối không bịa thêm chi tiết lạ hay làm biến dạng sản phẩm), rồi ghép thành một file video MP4 hoàn chỉnh gửi lại cho mình ngay nhé.`
            : this.isTalkingAd(control.job || {})
              ? `The image above is only an intermediate keyframe and is NOT the requested video. Do not create another image, caption, plan or question. Please immediately animate the same locked presenter and product (preserving exact product shape, labels and details with zero invented parts), perform every approved Vietnamese dialogue line with clear audio and accurate lip synchronization, generate every required moving scene, stitch to the exact requested duration, and attach only the final playable MP4.`
              : this.isPetAccessory(control.job || {})
                ? `The image above is only an intermediate keyframe and is NOT the requested video. Do not create another image, caption, explanation, plan or question. Please immediately use Muse video generation to animate the exact locked pet accessory and pet according to the assigned choreography. Generate all moving clips, stitch them to the exact requested duration, attach only the final playable MP4, and include no audio track. Preserve the product shape and details exactly, keep the pet anatomically correct and use no unsafe action.`
                : `The image above is only an intermediate keyframe and is NOT the requested video. Do not create another image, caption, explanation, plan or question. Please immediately use Muse video generation to animate that exact locked image and product (preserving 100% of the product's 3D shape, proportions, labels and real parts with zero invented details), generate all required moving clips, stitch them into the exact requested duration, and attach only the final playable MP4.`;
          await this.sendPrompt(client, correction, []);
          await delay(1000);
          continue;
        }
        if (
          type === "video" &&
          !state.busy &&
          !confirmationState.sent &&
          (Date.now() - lastConfirmationAt) > 5000 &&
          /văn bản dán sẵn|khối dán sẵn|khối kịch bản|xác nhận giúp|xác nhận lại|bạn có muốn mình làm|1-2 câu ngắn|viết lại giúp mình|bằng lời của chính bạn|bằng lời của bạn|đúng, làm video|tell me directly|in your own words|confirm before/i.test(state.tail || "")
        ) {
          confirmationState.sent = true;
          lastConfirmationAt = Date.now();
          onProgress(Math.max(range[0], 19), `Muse hỏi xác nhận · đang gửi câu xác nhận một lần`);
          const secs = Math.max(10, Number(control.expectedSeconds) || 20);
          const rawJobPrompt = String(control.job?.prompt || "").replace(/\[[^\]]{3,140}\]\s*\n?/g, "").trim();
          const actions = [...rawJobPrompt.matchAll(/Hành động(?:\s+sử dụng)?:\s*([^\n.]+)/gi)].map(m => m[1].trim()).filter(Boolean);
          const shortSummary = (actions.length ? actions.slice(0, 4).join(", ") : rawJobPrompt.replace(/\s+/g, " ")).slice(0, 140).replace(/\s+\S*$/, "");
          const confirmMsg = `Đúng rồi, bạn làm luôn giúp mình video ${secs} giây khổ dọc 9:16 nhé: quay sáng sủa, giữ giống 100% hình dáng và chi tiết sản phẩm trong ảnh (không thêm chi tiết lạ), quay cảnh ${shortSummary}; giữ nguyên số lượng và cách xếp sản phẩm như ảnh tham chiếu.`;
          await this.sendPrompt(client, confirmMsg, []);
          await delay(2000);
          continue;
        }
      }
      const elapsed = (Date.now() - started) / timeoutMs;
      const progress = Math.round(range[0] + (range[1] - range[0]) * Math.min(.92, elapsed));
      const elapsedMinutes = Math.max(1, Math.round((Date.now() - started) / 60000));
      onProgress(progress, `${type === "image" ? "Muse đang dựng ảnh sản phẩm" : "Muse đang render video"} · ${elapsedMinutes} phút`);
      await delay(2000);
    }
    if (candidate) return candidate;
    throw new Error(`Hết thời gian chờ Muse tạo ${type === "image" ? "ảnh" : "video"}`);
  }

  async _verifyDownloadedMedia(filePath, _expectedSeconds = 0) {
    if (!fs.existsSync(filePath)) throw new Error("File video tải về không tồn tại");
    const size = fs.statSync(filePath).size;
    if (size < 100 * 1024) throw new Error(`File video tải về quá nhỏ (${size} byte)`);
    const info = await probeMedia(filePath);
    if (!info.hasVideo || !info.durationSeconds) throw new Error("File tải về không phải video MP4 hợp lệ");
    return info;
  }

  async _stripAudioTrack(filePath) {
    const info = await probeMedia(filePath);
    if (!info.hasAudio) return filePath;
    const parsed = path.parse(filePath);
    const silentPath = path.join(parsed.dir, `${parsed.name}.silent-${Date.now()}.mp4`);
    try {
      await new Promise((resolve, reject) => {
        const process = spawn("ffmpeg", ["-y", "-i", filePath, "-map", "0:v:0", "-c:v", "copy", "-an", "-movflags", "+faststart", silentPath], { windowsHide: true, stdio: "ignore" });
        process.once("error", reject);
        process.once("exit", (code) => code === 0 ? resolve() : reject(new Error(`ffmpeg thoát với mã ${code}`)));
      });
      const silentInfo = await probeMedia(silentPath);
      if (!silentInfo.hasVideo || !silentInfo.durationSeconds) throw new Error("File sau xử lý không còn luồng video hợp lệ");
      if (silentInfo.durationSeconds < info.durationSeconds - 0.25) throw new Error("File sau xử lý bị thiếu thời lượng");
      if (silentInfo.hasAudio) throw new Error("File sau xử lý vẫn còn audio");
      fs.unlinkSync(filePath);
      fs.renameSync(silentPath, filePath);
      return filePath;
    } catch (error) {
      try { if (fs.existsSync(silentPath)) fs.unlinkSync(silentPath); } catch { }
      throw new Error(`Không thể tắt hoàn toàn âm thanh video Thú cưng: ${error.message}`);
    }
  }

  async downloadFromPage(client, mediaUrl, baseName, fallbackType, onProgress = () => { }, options = {}) {
    const ext = String(fallbackType || "").includes("video") ? ".mp4" : String(fallbackType || "").includes("png") ? ".png" : String(fallbackType || "").includes("webp") ? ".webp" : ".jpg";
    const isVideo = String(fallbackType || "").includes("video");
    const expectedSeconds = Math.max(0, Number(options.expectedSeconds) || 0);
    const safe = String(baseName || "muse-result").replace(/[<>:"/\\|?*\x00-\x1f]/g, "-").slice(0, 90);
    const datedDownloadRoot = ensureDatedFolder(this.downloadDir);
    const outputSubfolders = (Array.isArray(options.outputSubfolders) ? options.outputSubfolders : [options.outputSubfolder])
      .map(folder => String(folder || "").replace(/[^a-z0-9-]/gi, "").slice(0, 40))
      .filter(Boolean);
    const datedDownloadDir = outputSubfolders.length ? path.join(datedDownloadRoot, ...outputSubfolders) : datedDownloadRoot;
    fs.mkdirSync(datedDownloadDir, { recursive: true });
    const filePath = path.join(datedDownloadDir, `${safe}-${Date.now()}${ext}`);
    const partialPath = `${filePath}.part`;

    // Fast path: Muse normally exposes a signed HTTPS media URL. Stream it
    // straight to disk without copying the whole file through page JavaScript.
    if (/^https?:/i.test(mediaUrl)) {
      try {
        onProgress("Đang tải MP4 trực tiếp từ Muse");
        const response = await fetch(mediaUrl, { signal: AbortSignal.timeout(180000) });
        const contentType = response.headers.get("content-type") || "";
        if (!response.ok || !response.body || (!/video|octet-stream/i.test(contentType) && !/\.(mp4|webm)(\?|$)/i.test(mediaUrl))) throw new Error(`HTTP ${response.status}`);
        await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(partialPath));
        if (!fs.existsSync(partialPath) || fs.statSync(partialPath).size < 1024) throw new Error("File tải về rỗng");
        fs.renameSync(partialPath, filePath);
        if (isVideo) await this._verifyDownloadedMedia(filePath, expectedSeconds);
        return filePath;
      } catch (error) {
        try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch { }
        try { if (fs.existsSync(partialPath)) fs.unlinkSync(partialPath); } catch { }
      }
    }

    // Session/blob path: let Chrome's native downloader write the file. This
    // keeps cookies and avoids the very slow Base64/CDP chunk loop.
    const downloadScope = String(options.requestToken || `${Date.now()}-${Math.random().toString(16).slice(2)}`).replace(/[^a-z0-9_-]/gi, "-").slice(0, 120);
    const nativeDownloadDir = path.join(this.downloadDir, ".inflight", downloadScope);
    try {
      onProgress("Đang tải MP4 bằng trình tải của Chrome");
      fs.mkdirSync(nativeDownloadDir, { recursive: true });
      await client.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: nativeDownloadDir }).catch(() => { });
      const startedAt = Date.now();
      const baseline = new Map(fs.readdirSync(nativeDownloadDir).map(name => {
        const p = path.join(nativeDownloadDir, name);
        try { const stat = fs.statSync(p); return [p, `${stat.size}:${stat.mtimeMs}`]; } catch { return [p, ""]; }
      }));
      const fileName = path.basename(filePath);
      const clicked = await client.evaluate(`(()=>{try{const a=document.createElement('a');a.href=${JSON.stringify(mediaUrl)};a.download=${JSON.stringify(fileName)};a.style.display='none';document.body.appendChild(a);a.click();setTimeout(()=>a.remove(),1000);return true}catch(e){return false}})()`);
      if (clicked) {
        const stableSizes = new Map();
        // Give Chrome one minute, then use the authenticated page-fetch
        // fallback below instead of leaving the job at 97% for three minutes.
        for (let i = 0; i < 120; i++) {
          const candidates = fs.readdirSync(nativeDownloadDir)
            .filter(name => /\.(mp4|webm)$/i.test(name))
            .map(name => path.join(nativeDownloadDir, name))
            .filter(candidate => {
              if (this._claimedDownloadPaths.has(candidate)) return false;
              try {
                const stat = fs.statSync(candidate);
                const signature = `${stat.size}:${stat.mtimeMs}`;
                return candidate === filePath || !baseline.has(candidate) || (baseline.get(candidate) !== signature && stat.mtimeMs >= startedAt - 2000);
              } catch { return false; }
            })
            .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);

          for (const candidate of candidates) {
            const size = fs.statSync(candidate).size;
            const previous = stableSizes.get(candidate);
            stableSizes.set(candidate, { size, count: previous?.size === size ? (previous.count + 1) : 0 });
            if (size < 100 * 1024 || (stableSizes.get(candidate)?.count || 0) < 2) continue;
            try {
              if (isVideo) await this._verifyDownloadedMedia(candidate, expectedSeconds);
              this._claimedDownloadPaths.add(candidate);
              if (candidate !== filePath) fs.copyFileSync(candidate, filePath);
              if (isVideo) await this._verifyDownloadedMedia(filePath, expectedSeconds);
              try { fs.rmSync(nativeDownloadDir, { recursive: true, force: true }); } catch { }
              return filePath;
            } catch {
              // Never leave a corrupt/short candidate in the final downloads
              // folder. It must be validated before it becomes visible to the
              // user or is opened by the media player.
              try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch { }
            }
          }
          if (i > 0 && i % 20 === 0) onProgress(98, "Chrome chưa trả file · chuyển sang tải trực tiếp có phiên đăng nhập");
          await delay(500);
        }
      }
    } catch { }

    try { fs.rmSync(nativeDownloadDir, { recursive: true, force: true }); } catch { }

    // Compatibility fallback for unusual Muse URLs only.
    onProgress("Đang dùng chế độ tải tương thích");
    const key = `dl_${Date.now()}`;
    const prepared = await client.evaluate(`(async()=>{try{const r=await fetch(${JSON.stringify(mediaUrl)});if(!r.ok)return {ok:false,err:'HTTP '+r.status};const b=await r.blob();const bytes=new Uint8Array(await b.arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode.apply(null,bytes.subarray(i,i+32768));window[${JSON.stringify(key)}]=btoa(binary);return {ok:true,size:b.size,length:window[${JSON.stringify(key)}].length};}catch(e){return {ok:false,err:String(e)}}})()`);
    if (!prepared?.ok) throw new Error(`Không tải được media: ${prepared?.err || "unknown"}`);
    const parts = [];
    for (let offset = 0; offset < prepared.length; offset += 2000000) parts.push(await client.evaluate(`window[${JSON.stringify(key)}].slice(${offset},${offset + 2000000})`));
    await client.evaluate(`delete window[${JSON.stringify(key)}]`).catch(() => { });
    fs.writeFileSync(filePath, Buffer.from(parts.join(""), "base64"));
    if (isVideo) {
      try {
        await this._verifyDownloadedMedia(filePath, expectedSeconds);
      } catch (error) {
        try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch { }
        throw error;
      }
    }
    return filePath;
  }

  async produceVideo(job, onProgress = () => { }, control = {}) {
    if (!job.productImage || !fs.existsSync(job.productImage)) throw new Error("Luồng chưa có ảnh sản phẩm hợp lệ");
    job.requestToken = `MVF-${job.id || "job"}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const client = await this.openFreshThread();
    let videoPrompt = "";
    let beforeVideo = new Set();
    let beforeImage = new Set();
    try {
      const checkpoint = async () => { if (control.isCancelled?.()) { const error = new Error("Đã dừng theo yêu cầu"); error.code = "MUSE_STOPPED"; throw error; } await control.waitIfPaused?.(); };
      await checkpoint();
      onProgress(5, "Đã mở tab Muse riêng cho luồng này");
      const fashionJob = this.isFashionTryOn(job);
      const petJob = this.isPetAccessory(job);
      const refs = fashionJob
        ? [this.imageItem(job.productImage, "outfit"), ...(job.characterImage && fs.existsSync(job.characterImage) ? [this.imageItem(job.characterImage, "character")] : [])]
        : [this.imageItem(job.productImage, "product"), ...(job.characterImage && fs.existsSync(job.characterImage) ? [this.imageItem(job.characterImage, petJob ? "pet" : "character")] : [])];
      await this._withSendLock(async () => {
        await this.attachImages(client, refs);
        await checkpoint();
        // Snapshot every pre-existing artifact before the request is sent. A
        // repeated product must never make an older card look like new output.
        const initialMediaState = await this.agentState(client, { attempts: 4 });
        beforeVideo = new Set(initialMediaState.media.filter((m) => m.type === "video").map((m) => m.src));
        beforeImage = new Set(initialMediaState.media.filter((m) => m.type === "image").map((m) => m.src));
        videoPrompt = this.buildVideoPrompt(job);
        job.generatedPrompt = videoPrompt;
        onProgress(12, `Đã tải ${refs.length} ảnh tham chiếu · chuẩn bị prompt tự động`);
        try {
          await this.sendPrompt(client, videoPrompt, refs);
        } catch (error) {
          if (error.code !== "MUSE_ATTACHMENT_MISSING") throw error;
          onProgress(12, "Ảnh chưa nằm chắc trong ô Message · đang tải lại trước khi gửi");
          await this.attachImages(client, refs);
          await this.sendPrompt(client, videoPrompt, refs);
        }
      });
      onProgress(18, "Đã tự điền và gửi prompt hoàn chỉnh cho Muse");
      const normalizedPrompt = String(videoPrompt || "").replace(/\s+/g, " ").trim();
      const probeCandidates = videoPrompt.includes(job.requestToken)
        ? [job.requestToken]
        : [normalizedPrompt.slice(0, 45), normalizedPrompt.slice(-45)].filter(Boolean);
      let requestVisible = false;
      for (let attempt = 0; attempt < 12 && !requestVisible; attempt++) {
        requestVisible = await client.evaluate(`((probes) => {
          const text = (document.body?.innerText || '').replace(/\\s+/g, ' ');
          return probes.some(p => p && text.includes(p));
        })(${JSON.stringify(probeCandidates)})`).catch(() => false);
        if (!requestVisible) await delay(500);
      }
      if (!requestVisible) {
        throw new Error("Muse không xác nhận request token trong tab hiện tại; dừng để không lấy nhầm video từ tab khác.");
      }
      await this.revealThreadWindow(client);
      // Nhiều luồng Muse chạy đồng thời có thể nằm trong hàng render rất lâu.
      // 90 phút tránh đánh lỗi giả ở phút 20 trong khi Muse vẫn đang xử lý.
      const expectedSeconds = parseInt(job.duration, 10) || 0;
      const videoDeadline = Date.now() + 90 * 60 * 1000;
      let videoPath = "";
      let lastDownloadError = null;
      let pickedVideo = null;
      const museInteractionState = { sent: false };
      while (!videoPath && Date.now() < videoDeadline) {
        const remaining = Math.max(1000, videoDeadline - Date.now());
        const video = await this.waitForMedia(client, "video", beforeVideo, remaining, onProgress, [18, 94], { ...control, job, expectedSeconds, imageBaseline: beforeImage, requestToken: job.requestToken, confirmationState: museInteractionState });
        pickedVideo = video;
        onProgress(96, "Đã thấy ứng viên video · đang kiểm tra thời lượng và MP4");
        try {
          const outputInfo = outputInfoForMode(job.mode);
          const channelInfo = outputInfoForChannel(job.channel, job.channelLabel);
          videoPath = await this.downloadFromPage(client, video.src, `${outputInfo.prefix}-${path.parse(job.productImage).name}`, "video/mp4", (detail) => onProgress(97, detail), { expectedSeconds, requestToken: job.requestToken, outputSubfolders: [channelInfo.folder, outputInfo.folder] });
          if (petJob) {
            onProgress(99, "Đang tắt hoàn toàn âm thanh video Thú cưng");
            videoPath = await this._stripAudioTrack(videoPath);
          }
        } catch (error) {
          lastDownloadError = error;
          beforeVideo.add(video.src);
          onProgress(93, `${error.message} · tiếp tục chờ video hoàn chỉnh trên Muse`);
          await delay(1500);
        }
      }
      if (!videoPath) throw lastDownloadError || new Error("Muse chưa trả video MP4 hoàn chỉnh trong thời gian chờ");
      const finalInfo = await probeMedia(videoPath).catch(() => ({ durationSeconds: 0 }));
      const actualSeconds = Math.round(Number(finalInfo?.durationSeconds) || 0);
      const shortVideoNote = expectedSeconds >= 15 && actualSeconds > 0 && actualSeconds < expectedSeconds - 1.5
        ? `(video ${actualSeconds}s)`
        : "";
      onProgress(100, shortVideoNote ? `Hoàn tất ${shortVideoNote}` : "Hoàn tất và đã tải video về máy");
      this.log(`Hoàn tất ${path.basename(job.productImage)} → ${path.basename(videoPath)}${shortVideoNote ? ` ${shortVideoNote}` : ""}`);
      return { videoPath, generatedPrompt: videoPrompt, shortVideoNote, actualSeconds, accountLimited: Boolean(pickedVideo?.accountLimited) };
    } finally { client.close(); }
  }

  /**
   * Generates a single image via Muse AI chat (optionally with reference images)
   * and downloads it into the downloads/images/YYYY-MM-DD folder.
   */
  async generateImage(options = {}, onProgress = () => { }) {
    const promptText = String(options.prompt || "").trim();
    if (!promptText) throw new Error("Chưa nhập mô tả hình ảnh.");
    const aspect = String(options.aspect || "9:16").trim();
    const negative = String(options.negative || "").trim();
    const refImages = Array.isArray(options.refImages) ? options.refImages.filter(p => p && fs.existsSync(p)).slice(0, 4) : [];
    return this._withSendLock(async () => {
      const client = await this.openFreshThread();
      try {
        onProgress(15, "Đang mở luồng Muse tạo ảnh...");
        const fileItems = refImages.map(p => ({ filePath: p, path: p, name: path.basename(p) }));
        if (fileItems.length) {
          await this.attachImages(client, fileItems, { silent: true });
        }
        const before = await this.agentState(client).catch(() => ({ media: [] }));
        const beforeImages = new Set((before?.media || []).filter(m => m.type === "image").map(m => m.src));
        const fullPrompt = [
          `Create a high-quality image, aspect ratio ${aspect}.`,
          promptText,
          negative ? `Avoid / negative prompt: ${negative}.` : "",
          refImages.length ? "Preserve key visual details and identity from the attached reference image(s)." : "",
          "Generate and attach only the final image."
        ].filter(Boolean).join("\n");
        onProgress(35, "Đang gửi yêu cầu tạo ảnh lên Muse...");
        await this.sendPrompt(client, fullPrompt, fileItems);
        const imageCandidate = await this.waitForMedia(client, "image", beforeImages, 180000, onProgress, [40, 92], { job: { mode: "image" } });
        onProgress(95, "Đang lấy ảnh hiển thị lên tool...");
        const dataUrl = await client.evaluate(`(async()=>{
          const src=${JSON.stringify(imageCandidate.src)};
          try{
            const res=await fetch(src,{credentials:'include'});
            const blob=await res.blob();
            return await new Promise((ok,fail)=>{const r=new FileReader();r.onload=()=>ok(r.result||'');r.onerror=fail;r.readAsDataURL(blob);});
          }catch(e){
            const imgs=[...document.querySelectorAll('img')];
            const img=imgs.find(i=>(i.currentSrc||i.src)===src);
            if(img&&img.naturalWidth>0){
              const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;
              c.getContext('2d').drawImage(img,0,0);
              return c.toDataURL('image/png');
            }
            return '';
          }
        })()`);
        if (!dataUrl || !String(dataUrl).startsWith("data:image/")) {
          throw new Error("Không đọc được dữ liệu ảnh từ Muse.");
        }
        onProgress(100, "Đã tạo xong ảnh");
        return { dataUrl, aspect, prompt: promptText, provider: "muse:image" };
      } finally {
        if (client?.targetId) {
          await httpJson(`http://127.0.0.1:${this.port}/json/close/${client.targetId}`, 3000).catch(() => { });
        }
        try { client?.close?.(); } catch { }
      }
    });
  }

  async submit(job) {
    const { client } = await this.pageClient();
    try {
      await client.send("Page.bringToFront");
      const instruction = job.mode === "video"
        ? `Create a ${job.duration || "8s"} video, ${job.aspect || "9:16"}, ${job.quality || "1K"}. ${job.prompt}`
        : job.mode === "image"
          ? `Create an image, aspect ratio ${job.aspect || "1:1"}. ${job.prompt}`
          : job.prompt;
      const payload = JSON.stringify({ mode: job.mode, text: instruction });
      const result = await client.evaluate(`(async()=>{
        const job=${payload};
        const wait=(ms)=>new Promise(r=>setTimeout(r,ms));
        const visible=(el)=>!!(el&&el.getBoundingClientRect().width&&el.getBoundingClientRect().height);
        const allButtons=()=>Array.from(document.querySelectorAll('button,[role="button"]')).filter(visible);
        const textOf=(el)=>(el.innerText||el.textContent||el.getAttribute('aria-label')||el.title||'').trim();
        const modeNames=job.mode==='video'?['muse-video','video']:job.mode==='image'?['muse-image','image']:['muse-spark','chat'];
        const exact=allButtons().find(b=>modeNames.some(n=>textOf(b).toLowerCase().includes(n)));
        if(exact){ exact.click(); await wait(600); }
        let input=Array.from(document.querySelectorAll('textarea,[contenteditable="true"],[role="textbox"]')).filter(visible).pop();
        if(!input) return {ok:false,reason:'Không tìm thấy ô nhập prompt. Hãy mở trang chat Muse.ai rồi thử lại.'};
        input.focus();
        if(input.tagName==='TEXTAREA'||input.tagName==='INPUT'){
          const setter=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input),'value')?.set;
          if(setter) setter.call(input,job.text); else input.value=job.text;
        }else{
          input.textContent=job.text;
          input.innerHTML=''; input.appendChild(document.createTextNode(job.text));
        }
        input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:job.text}));
        input.dispatchEvent(new Event('change',{bubbles:true}));
        await wait(500);
        const sendRx=/send|submit|generate|create|gửi|tạo|go|arrow-up/i;
        let send=allButtons().filter(b=>!b.disabled).find(b=>sendRx.test(textOf(b)));
        if(!send){
          const form=input.closest('form');
          if(form) send=Array.from(form.querySelectorAll('button')).filter(visible).find(b=>!b.disabled);
        }
        if(send){send.click();return {ok:true,method:'button',button:textOf(send)};}
        input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true}));
        input.dispatchEvent(new KeyboardEvent('keyup',{key:'Enter',code:'Enter',bubbles:true,cancelable:true}));
        return {ok:true,method:'enter'};
      })()`);
      if (!result || !result.ok) throw new Error(result?.reason || "Không gửi được prompt");
      this.log(`Đã gửi ${job.mode}: ${job.prompt.slice(0, 80)}`);
      return result;
    } finally { client.close(); }
  }

  async scanMedia() {
    const { client } = await this.pageClient();
    try {
      const links = await client.evaluate(`(()=>Array.from(new Set(Array.from(document.querySelectorAll('video[src],video source[src],img[src],a[href]')).map(el=>el.currentSrc||el.src||el.href).filter(u=>{const lower=String(u||'').toLowerCase();const clean=lower.split('?')[0].split('#')[0];return (lower.startsWith('http://')||lower.startsWith('https://'))&&(['.mp4','.webm','.png','.jpg','.jpeg','.webp'].some(ext=>clean.endsWith(ext))||['media','artifact','deliverable','generated'].some(h=>lower.includes(h)))}))))()`);
      const saved = [];
      for (const url of links || []) {
        try {
          const response = await fetch(url);
          if (!response.ok) continue;
          const type = response.headers.get("content-type") || "";
          const ext = type.includes("video") ? ".mp4" : type.includes("png") ? ".png" : type.includes("webp") ? ".webp" : ".jpg";
          const name = `muse-${Date.now()}-${saved.length + 1}${ext}`;
          const datedDownloadDir = ensureDatedFolder(this.downloadDir);
          const savedPath = path.join(datedDownloadDir, name);
          fs.writeFileSync(savedPath, Buffer.from(await response.arrayBuffer()));
          saved.push(savedPath);
        } catch { }
      }
      this.log(`Quét media: lưu được ${saved.length} file mới`);
      return saved;
    } finally { client.close(); }
  }

  async setVisible(visible) {
    await this.ensureChrome();
    this.hidden = !visible;
    if (visible) await this._setNativeChromeWindowsVisible(true).catch(() => { });
    const version = await httpJson(`http://127.0.0.1:${this.port}/json/version`, 5000);
    const browserClient = new CDP(version.webSocketDebuggerUrl);
    await browserClient.connect();
    try {
      const targets = await httpJson(`http://127.0.0.1:${this.port}/json/list`, 5000);
      const windowIds = new Set();
      for (const target of targets.filter((item) => item.type === "page" && /muse\.ai/i.test(item.url || ""))) {
        try {
          const info = await browserClient.send("Browser.getWindowForTarget", { targetId: target.id || target.targetId });
          if (info?.windowId) windowIds.add(info.windowId);
        } catch { }
      }
      for (const windowId of windowIds) {
        await browserClient.send("Browser.setWindowBounds", { windowId, bounds: { windowState: visible ? "normal" : "minimized" } }).catch(() => { });
      }
      if (!visible) await this._setNativeChromeWindowsVisible(false);
      return true;
    } finally { browserClient.close(); }
  }
}

module.exports = { MuseController, isTransientCdpError, outputInfoForMode, outputInfoForChannel };

