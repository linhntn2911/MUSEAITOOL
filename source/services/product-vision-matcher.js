"use strict";

const fs = require("node:fs");
const path = require("node:path");

function mimeFor(filePath) {
  const lower = String(filePath || "").toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

async function discoverGenerateModels(apiKey) {
  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) return [];
    const data = await response.json();
    return (Array.isArray(data.models) ? data.models : [])
      .filter(item => Array.isArray(item.supportedGenerationMethods) && item.supportedGenerationMethods.includes("generateContent"))
      .map(item => String(item.name || "").replace(/^models\//, ""))
      .filter(Boolean)
      .sort((a, b) => (/flash/i.test(a) ? 0 : 1) - (/flash/i.test(b) ? 0 : 1));
  } catch (_) { return []; }
}

function prioritizeVisionModels(models = []) {
  const unique = Array.from(new Set(models.filter(Boolean).filter(name => !/(?:-tts|tts-|audio|embedding|robotics|computer-use)/i.test(String(name)))));
  return unique.sort((a, b) => {
    const score = name => {
      const n = String(name).toLowerCase();
      if (/3\.(?:5|6).*flash/.test(n)) return 0;
      if (/flash-lite/.test(n)) return 1;
      if (/2\.5.*flash(?!-lite)/.test(n)) return 2;
      if (/2\.0.*flash/.test(n)) return 3;
      if (/1\.5.*flash/.test(n)) return 4;
      return 5;
    };
    return score(a) - score(b);
  });
}

const imagePartCache = new Map();

async function imagePartFromUrl(url) {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  const cached = imagePartCache.get(url);
  if (cached && (Date.now() - cached.at) < 10 * 60 * 1000) return cached.part;
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) return null;
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > 4 * 1024 * 1024) return null;
  const part = { inlineData: { mimeType: response.headers.get("content-type")?.split(";")[0] || "image/jpeg", data: bytes.toString("base64") } };
  if (imagePartCache.size > 300) imagePartCache.clear();
  imagePartCache.set(url, { at: Date.now(), part });
  return part;
}

async function extractReferenceTitle({ apiKey, model, referencePath, instruction = "" }) {
  const selectedModel = model || "gemini-3.5-flash-lite";
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(selectedModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const image = { inlineData: { mimeType: mimeFor(referencePath), data: fs.readFileSync(referencePath).toString("base64") } };
  const response = await fetch(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(600000),
    body: JSON.stringify({
      contents: [{ role: "user", parts: [
        { text: instruction || "Chỉ đọc ẢNH SẢN PHẨM GỐC đính kèm. Không đọc caption, không suy đoán từ ngữ cảnh. OCR chính xác tên sản phẩm/thương hiệu/loại sản phẩm được in hoặc hiển thị trên chính ảnh; bỏ qua người mẫu, chữ hướng dẫn chung và chữ giao diện. Trả JSON productTitle là chuỗi ngắn nhất đủ để tìm sản phẩm trong Showcase; nếu ảnh không có tên đọc được thì để rỗng." }, image
      ] }],
      generationConfig: { temperature: 0, maxOutputTokens: 250, responseMimeType: "application/json" }
    })
  });
  const rawResponse = await response.text();
  if (!response.ok) throw new Error(`Gemini OCR tiêu đề lỗi HTTP ${response.status}: ${rawResponse.slice(0, 500)}`);
  const data = JSON.parse(rawResponse);
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  try {
    return String(JSON.parse(cleaned).productTitle || "").trim();
  } catch (_) {
    const m = cleaned.match(/"productTitle"\s*:\s*"([^"]+)"/i);
    if (m && m[1]) return m[1].trim();
    if (/^[\{\[]/.test(cleaned)) return "";
    return cleaned.replace(/^productTitle\s*[:：]\s*/i, "").replace(/^['\"]|['\"]$/g, "").trim();
  }
}

async function rankShowcaseProducts({ apiKey, model, referencePath, referenceTitleHint = "", referenceDescriptionHint = "", products = [] }) {
  if (!apiKey) throw new Error("Chưa có Gemini API key để đối chiếu hình ảnh.");
  if (!referencePath || !fs.existsSync(referencePath)) throw new Error("Không tìm thấy ảnh sản phẩm gốc để đối chiếu.");
  const allValid = products.filter(p => p && p.id);
  if (!allValid.length) return { selectedProductId: "", confidence: 0, reason: "Showcase chưa có sản phẩm hợp lệ." };
  let referenceTitle = "";
  let ocrError = "";
    const discovered = await discoverGenerateModels(apiKey);
    const ocrModels = prioritizeVisionModels([...discovered, model || "gemini-3.5-flash-lite", "gemini-3.5-flash-lite", "gemini-3.6-flash"]);
  for (const ocrModel of ocrModels) {
    try {
      referenceTitle = await extractReferenceTitle({ apiKey, model: ocrModel, referencePath });
      if (referenceTitle) break;
      } catch (error) {
        ocrError = /429|quota|rate.?limit|exceeded/i.test(error.message || "")
          ? "Gemini đã hết hạn mức (HTTP 429). Hãy chờ reset quota hoặc dùng API key có billing."
          : (error.message || String(error));
        if (/429|quota|rate.?limit|exceeded/i.test(error.message || "")) break;
      }
  }
  if (!referenceTitle) {
    // A second pass asks for all visible product text; it still receives only
    // the product image and never the generated caption.
    try {
      referenceTitle = await extractReferenceTitle({
        apiKey, model: ocrModels[0] || "gemini-3.5-flash-lite", referencePath,
        instruction: "Đây là ảnh sản phẩm gốc. Hãy phóng to/đọc mọi chữ in trên bao bì, nhãn hoặc ảnh sản phẩm (không đọc caption bên ngoài ảnh). Trả JSON productTitle là tên thương hiệu + loại sản phẩm rõ nhất nhìn thấy; không được suy đoán. Nếu hoàn toàn không có chữ đọc được thì để chuỗi rỗng."
      });
    } catch (error) { ocrError = /429|quota|rate.?limit|exceeded/i.test(error.message || "") ? "Gemini đã hết hạn mức (HTTP 429). Hãy chờ reset quota hoặc dùng API key có billing." : (error.message || String(error)); }
  }
  const linkTitle = String(referenceTitleHint || "").trim();
  const linkDescription = String(referenceDescriptionHint || "").trim();
  if (!referenceTitle && linkTitle) referenceTitle = linkTitle;

  const hintWords = `${referenceTitle} ${linkTitle} ${linkDescription}`
    .toLowerCase()
    .split(/[^a-z0-9\u00C0-\u024F\u1E00-\u1EFF]+/i)
    .filter(w => w.length >= 2);
  const scoreCandidate = (p) => {
    if (!hintWords.length) return 0;
    const title = String(p.title || p.name || "").toLowerCase();
    let hits = 0;
    for (const w of hintWords) {
      if (title.includes(w)) hits++;
    }
    return hits;
  };
  const sortedCandidates = [...allValid].sort((a, b) => scoreCandidate(b) - scoreCandidate(a));
  const refImageBase64 = fs.readFileSync(referencePath).toString("base64");
  const refImageMime = mimeFor(referencePath);
  const availableModels = prioritizeVisionModels(await discoverGenerateModels(apiKey));
  const fallbackModel = /flash-lite/i.test(String(model || "")) ? "gemini-3.5-flash-lite" : (model || "gemini-3.5-flash-lite");
  const modelQueue = Array.from(new Set([fallbackModel, ...availableModels.slice(0, 4), "gemini-3.5-flash-lite", "gemini-3.6-flash"].filter(Boolean)));

  const BATCH_SIZE = 10;
  let bestResult = { selectedProductId: "", confidence: 0, reason: "Không tìm thấy sản phẩm khớp trong Showcase.", referenceTitle };
  for (let offset = 0; offset < sortedCandidates.length; offset += BATCH_SIZE) {
    const candidates = sortedCandidates.slice(offset, offset + BATCH_SIZE);
    const parts = [
      { text: `ẢNH GỐC CẦN TÌM (ground truth).${referenceTitle ? ` Tiêu đề/chữ đọc được: ${referenceTitle}.` : " Ảnh gốc không có chữ tiêu đề rõ ràng, hãy đối chiếu trực tiếp bằng hình ảnh sản phẩm."}${linkTitle ? `\nTên lấy từ link sản phẩm: ${linkTitle}` : ""}${linkDescription ? `\nMô tả/công dụng lấy từ link: ${linkDescription}` : ""}` },
      { inlineData: { mimeType: refImageMime, data: refImageBase64 } }
    ];
    const candidateImages = await Promise.all(
      candidates.map(p => imagePartFromUrl(p.imageUrl || p.image || "").catch(() => null))
    );
    for (let i = 0; i < candidates.length; i++) {
      const p = candidates[i];
      parts.push({ text: `ỨNG VIÊN ${i + 1}; Product ID=${p.id}; tên=${p.title || p.name || ""}` });
      if (candidateImages[i]) parts.push(candidateImages[i]);
    }
    parts.push({ text: "Đối chiếu ẢNH GỐC với TOÀN BỘ ứng viên trong nhóm này. PHẢI KHỚP ĐÚNG CHÍNH XÁC CÙNG MỘT SẢN PHẨM (đúng loại sản phẩm, kiểu dáng, cấu trúc, số lượng, họa tiết/hình in chính). KHÔNG ĐƯỢC chọn nhầm sản phẩm khác dù cùng màu sắc hoặc cùng chủ đề (ví dụ: không được ghép tranh/lịch treo tường với khánh treo hay bao lì xì). Nếu không có ứng viên nào thực sự là đúng sản phẩm trong ảnh gốc, BẮT BUỘC trả selectedProductId rỗng và confidence <= 0.3." });

    let raw = "";
    let lastHttpError = "";
    for (const selectedModel of modelQueue) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(selectedModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts }],
          systemInstruction: { parts: [{ text: "Bạn là bộ đối chiếu sản phẩm chính xác cao. Chỉ chọn selectedProductId khi ứng viên đúng là cùng một sản phẩm với ảnh gốc (khớp loại sản phẩm, hình dáng, cấu trúc, họa tiết/nhãn chính). Không chọn gượng ép sản phẩm khác loại chỉ vì cùng tông màu hay chủ đề. Trả về JSON gồm selectedProductId (rỗng nếu không khớp), confidence (0..1), referenceTitle (tên ngắn gọn tiếng Việt hoặc rỗng) và reason (ngắn gọn tiếng Việt)." }] },
          generationConfig: { temperature: 0, maxOutputTokens: 1024, responseMimeType: "application/json" }
        }),
        signal: AbortSignal.timeout(600000)
      });
      raw = await response.text();
      if (response.ok) { lastHttpError = ""; break; }
      lastHttpError = response.status === 429
        ? "Gemini API tạm hết hạn mức (HTTP 429). Hãy chờ vài giây rồi thử lại hoặc dùng API key có billing."
        : `Gemini đối chiếu ảnh lỗi HTTP ${response.status}: ${raw.slice(0, 200)}`;
      if (![404, 429, 500, 502, 503, 504].includes(response.status)) break;
    }
    if (lastHttpError) throw new Error(lastHttpError);
    const parsed = JSON.parse(raw);
    const text = parsed.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const candResult = parseVisionMatchResult(text, candidates, referenceTitle);
    if (candResult.selectedProduct && candResult.confidence > bestResult.confidence) {
      bestResult = candResult;
    } else if (!bestResult.selectedProduct && candResult.reason && !bestResult.reason) {
      bestResult.reason = candResult.reason;
    }
    if (candResult.selectedProduct && candResult.confidence >= 0.96) {
      return candResult;
    }
  }
  return bestResult;
}

function parseVisionMatchResult(rawText, candidates = [], fallbackRefTitle = "") {
  const cleaned = String(rawText || "{}").replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  const jsonText = cleaned.startsWith("{") ? cleaned : (start >= 0 && end > start ? cleaned.slice(start, end + 1) : "{}");
  let result = {};
  try {
    result = JSON.parse(jsonText || "{}");
  } catch (_) {
    const idMatch = cleaned.match(/"selectedProductId"\s*:\s*"([^"]*)"/i);
    const confMatch = cleaned.match(/"confidence"\s*:\s*([0-9.]+)/i);
    const reasonMatch = cleaned.match(/"reason"\s*:\s*"([^"]*)/i);
    const refTitleMatch = cleaned.match(/"referenceTitle"\s*:\s*"([^"]*)/i);
    result = {
      selectedProductId: idMatch ? idMatch[1] : "",
      confidence: confMatch ? Number(confMatch[1]) : 0,
      referenceTitle: refTitleMatch ? refTitleMatch[1] : "",
      reason: reasonMatch ? reasonMatch[1] : "Phản hồi AI bị cắt ngắn."
    };
  }
  const found = candidates.find(p => String(p.id) === String(result.selectedProductId || ""));
  const candConf = Math.max(0, Math.min(1, Number(result.confidence) || 0));
  const candRefTitle = String(result.referenceTitle || fallbackRefTitle || "").trim();
  return {
    referenceTitle: candRefTitle && !/^[\{\[]/.test(candRefTitle) ? candRefTitle : fallbackRefTitle,
    selectedProductId: found ? String(found.id) : "",
    confidence: found ? candConf : 0,
    reason: String(result.reason || ""),
    selectedProduct: found || null
  };
}

function normalizeVn(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase();
}

const LOOSE_KEYWORD_STOPWORDS = new Set([
  "hinh", "mau", "nen", "cua", "cho", "voi", "trong", "anh", "san", "pham",
  "loai", "kem", "nhu", "thiet", "ke", "do", "vang", "trang", "den", "xanh",
  "lon", "nho", "dep", "cao", "cap", "moi", "nhat", "combo", "set", "bo", "cai"
]);

function extractLooseKeywords(text) {
  const tokens = normalizeVn(text)
    .split(/[^a-z0-9]+/)
    .filter(w => w.length >= 2 && !LOOSE_KEYWORD_STOPWORDS.has(w));
  return Array.from(new Set(tokens));
}

function scoreProductByKeywords(product, keywords) {
  if (!keywords.length) return 0;
  const title = normalizeVn(product?.title || product?.name || "");
  let hits = 0;
  for (const kw of keywords) {
    if (title.includes(kw)) hits++;
  }
  return hits;
}

async function matchShowcaseWithMuse({ muse, referencePath, referenceTitleHint = "", referenceDescriptionHint = "", products = [], signal = null }) {
  if (!muse || typeof muse.askTextWithImages !== "function") {
    throw new Error("Muse chưa sẵn sàng để đối chiếu ảnh dự phòng.");
  }
  if (!referencePath || !fs.existsSync(referencePath)) {
    throw new Error("Không tìm thấy ảnh sản phẩm gốc để đối chiếu.");
  }
  const allValid = products.filter(p => p && p.id);
  if (!allValid.length) {
    return { selectedProductId: "", confidence: 0, reason: "Showcase chưa có sản phẩm hợp lệ.", selectedProduct: null };
  }
  const linkTitle = String(referenceTitleHint || "").trim();
  const linkDescription = String(referenceDescriptionHint || "").trim();
  const BATCH_SIZE = 150;
  const marker = "--- TRẢ LỜI JSON BÊN DƯỚI ---";
  let bestResult = { selectedProductId: "", confidence: 0, reason: "Không tìm thấy sản phẩm khớp trong Showcase qua Muse.", referenceTitle: linkTitle, selectedProduct: null };
  const fileItems = [{ filePath: referencePath, path: referencePath, name: path.basename(referencePath) }];

  const pool = [...allValid];
  if (linkTitle || linkDescription) {
    const initKw = extractLooseKeywords(`${linkTitle} ${linkDescription}`);
    if (initKw.length) {
      pool.sort((a, b) => scoreProductByKeywords(b, initKw) - scoreProductByKeywords(a, initKw));
    }
  }

  while (pool.length > 0) {
    if (signal?.aborted) {
      const err = new Error("Đã dừng đối chiếu theo yêu cầu.");
      err.code = "VERIFY_CANCELLED";
      throw err;
    }
    const candidates = pool.splice(0, BATCH_SIZE);
    const listLines = candidates.map((p, idx) => `${idx + 1}. ID=${p.id}|${String(p.title || p.name || "").replace(/\s+/g, " ").trim().slice(0, 65)}`).join("\n");
    const prompt = [
      "CHỈ TRẢ LỜI BẰNG TEXT JSON, TUYỆT ĐỐI KHÔNG TẠO ẢNH HAY TẠO VIDEO.",
      "Hãy xem ẢNH SẢN PHẨM ĐÍNH KÈM và đối chiếu với danh sách sản phẩm Showcase TikTok bên dưới.",
      linkTitle ? `Gợi ý từ khóa sản phẩm: ${linkTitle}` : "",
      linkDescription ? `Gợi ý mô tả: ${linkDescription}` : "",
      "Cách đối chiếu: Tìm theo TỪ KHÓA và ĐÚNG LOẠI SẢN PHẨM (tên trên Showcase có thể viết tắt hoặc dùng từ đồng nghĩa như bìa lịch / lịch bloc / tranh treo / khánh treo / ... chứ không nhất thiết trùng y nguyên cụm từ gợi ý). CHỈ chọn selectedProductId khi đúng loại sản phẩm và đúng mẫu/nhân vật chính trong ảnh; KHÔNG chọn nhầm món khác loại chỉ vì cùng màu. Nếu không có trong danh sách này thì để selectedProductId rỗng và confidence <= 0.3.",
      "Danh sách sản phẩm Showcase:",
      listLines,
      "Hãy trả về đúng 1 JSON object gồm các khóa: selectedProductId, confidence (số 0 đến 1), referenceTitle (tên ngắn gọn tiếng Việt của sản phẩm trong ảnh), reason (lý do ngắn gọn tiếng Việt).",
      marker
    ].filter(Boolean).join("\n");

    const replyText = await muse.askTextWithImages(prompt, fileItems, { marker, timeoutMs: 90000, signal });
    const candResult = parseVisionMatchResult(replyText, candidates, linkTitle);
    if (candResult.selectedProduct && candResult.confidence > bestResult.confidence) {
      bestResult = candResult;
    } else if (!bestResult.selectedProduct && candResult.reason) {
      bestResult.reason = candResult.reason;
      if (candResult.referenceTitle) bestResult.referenceTitle = candResult.referenceTitle;
    }
    if (candResult.selectedProduct && candResult.confidence >= 0.85) {
      return candResult;
    }
    if (pool.length > 0) {
      const discoveredKw = extractLooseKeywords(`${candResult.referenceTitle || ""} ${linkTitle} ${linkDescription}`);
      if (discoveredKw.length) {
        pool.sort((a, b) => scoreProductByKeywords(b, discoveredKw) - scoreProductByKeywords(a, discoveredKw));
      }
    }
  }
  return bestResult;
}

module.exports = { rankShowcaseProducts, matchShowcaseWithMuse };
