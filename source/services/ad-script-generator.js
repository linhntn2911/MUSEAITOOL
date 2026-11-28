"use strict";

const fs = require("node:fs");
const path = require("node:path");
const https = require("node:https");

function imagePart(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const ext = path.extname(filePath).toLowerCase();
  const mimeType = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
  return { inlineData: { mimeType, data: fs.readFileSync(filePath).toString("base64") } };
}

function normalizeScene(scene = {}, index, duration, sceneCount) {
  const step = duration / sceneCount;
  const start = Math.round(index * step * 10) / 10;
  const end = index === sceneCount - 1 ? duration : Math.round((index + 1) * step * 10) / 10;
  return {
    start,
    end,
    purpose: String(scene.purpose || "Giới thiệu sản phẩm").trim(),
    visual: String(scene.visual || "Nhân vật giới thiệu sản phẩm trước máy quay").trim(),
    action: String(scene.action || "Nhân vật cầm và sử dụng sản phẩm tự nhiên").trim(),
    camera: String(scene.camera || "Khung hình dọc 9:16, camera chuyển động nhẹ").trim(),
    dialogue: String(scene.dialogue || "").trim()
  };
}

function buildMuseTalkingPrompt(script, options = {}) {
  const duration = Number(options.duration) || 20;
  const sceneLines = script.scenes.map((scene, index) =>
    `CẢNH ${index + 1} (${scene.start}-${scene.end}s)\nMục đích: ${scene.purpose}\nHình ảnh: ${scene.visual}\nHành động: ${scene.action}\nMáy quay: ${scene.camera}\nLời thoại chính xác: “${scene.dialogue}”`
  ).join("\n\n");
  return `[TALKING_AD_MODE — QUẢNG CÁO CÓ NHÂN VẬT NÓI]\n` +
    `Tạo một video quảng cáo sản phẩm dọc 9:16 dài đúng ${duration} giây, có nhân vật nói tiếng Việt và âm thanh rõ ràng.\n\n` +
    `[VAI TRÒ ẢNH THAM CHIẾU]\nẢnh SẢN PHẨM là nguồn sự thật duy nhất cho sản phẩm. Nếu có ảnh NHÂN VẬT, giữ nguyên khuôn mặt, tóc, vóc dáng và nhận diện của người đó trong toàn bộ video; không thay người giữa các cảnh. Không lấy khuôn mặt hoặc người mẫu in trên bao bì làm nhân vật thật.\n\n` +
    `[KHÓA CỨNG SẢN PHẨM]\nGiữ chính xác loại sản phẩm, hình dáng, tỷ lệ, kích thước tương đối, màu sắc, vật liệu, nhãn, logo, chữ, họa tiết, bao bì và mọi chi tiết nhìn thấy từ ảnh gốc. Không đổi SKU, không thay bằng sản phẩm tương tự, không vẽ lại nhãn, không kéo dài, bóp méo, đổi màu hoặc tạo thêm biến thể.\n\n` +
    `[NHÂN VẬT, THOẠI VÀ KHẨU HÌNH]\nChỉ một nhân vật chính nói. Giữ cùng một giọng tiếng Việt, cùng cao độ và tốc độ giữa các cảnh. Nhân vật phải nói ĐÚNG NGUYÊN VĂN từng câu thoại, không tự thêm câu, không đổi từ và không nói chồng cảnh. Khẩu hình đồng bộ tự nhiên với từng âm tiết; khi nói phải thấy rõ miệng, không che môi bằng sản phẩm hoặc bàn tay. Giọng nói tự nhiên như người thật, không méo tiếng, không giọng robot, không nhạc lấn lời.\n\n` +
    `[KHÓA GIẢI PHẪU VÀ DIỄN XUẤT]\nNhân vật có đúng hai tay, hai bàn tay và mười ngón; không sinh thêm tay, ngón hoặc khuôn mặt. Nhân vật vừa nói vừa cầm, chỉ hoặc thao tác sản phẩm hợp lý; chuyển động rõ ràng, không đứng im như ảnh, không chỉ zoom/pan trên ảnh tĩnh. Không đưa ra công dụng, thông số hoặc cam kết không có bằng chứng từ ảnh và ý tưởng người dùng.\n\n` +
    `[KỊCH BẢN ĐÃ DUYỆT — THỰC HIỆN ĐÚNG]\nTiêu đề: ${script.title}\nÝ tưởng: ${script.concept}\nPhong cách giọng: ${script.voiceDirection}\n\n${sceneLines}\n\n` +
    `[ĐẦU RA BẮT BUỘC]\nTạo đủ các clip thành phần rồi ghép thành MỘT MP4 hoàn chỉnh đúng ${duration} giây. Giữ nhân vật, bối cảnh, sản phẩm, giọng nói và âm lượng nhất quán. Không trả về ảnh tĩnh, kế hoạch, caption hay lời giải thích; chỉ đính kèm video MP4 phát được.`;
}

function validateScript(raw = {}, options = {}) {
  const duration = Math.max(10, Math.min(60, Number(options.duration) || 20));
  const sceneCount = Math.max(2, Math.min(6, Number(options.sceneCount) || 4));
  const inputScenes = Array.isArray(raw.scenes) ? raw.scenes.slice(0, sceneCount) : [];
  while (inputScenes.length < sceneCount) inputScenes.push({});
  const script = {
    productName: String(raw.productName || "Sản phẩm trong ảnh").trim().slice(0, 100),
    title: String(raw.title || "Video quảng cáo sản phẩm").trim().slice(0, 120),
    concept: String(raw.concept || "Nhân vật trải nghiệm và giới thiệu sản phẩm").trim().slice(0, 500),
    voiceDirection: String(raw.voiceDirection || "Tự nhiên, gần gũi, rõ ràng").trim().slice(0, 300),
    scenes: inputScenes.map((scene, index) => normalizeScene(scene, index, duration, sceneCount))
  };
  script.fullDialogue = script.scenes.map(scene => scene.dialogue).filter(Boolean).join(" ");
  script.musePrompt = buildMuseTalkingPrompt(script, { duration });
  return script;
}

function callGemini({ apiKey, model, productImage, characterImage, idea, style, duration, sceneCount }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const parts = [];
  const product = imagePart(productImage);
  const character = imagePart(characterImage);
  if (product) parts.push({ text: "ẢNH 1 — SẢN PHẨM:" }, product);
  if (character) parts.push({ text: "ẢNH 2 — NHÂN VẬT SẼ NÓI:" }, character);
  parts.push({ text: `Ý tưởng người dùng: ${idea || "Tạo quảng cáo sản phẩm hấp dẫn, chân thực"}\nPhong cách: ${style}\nThời lượng: ${duration} giây\nSố cảnh: ${sceneCount}` });

  const body = {
    contents: [{ role: "user", parts }],
    systemInstruction: { parts: [{ text: `Bạn là biên kịch quảng cáo video ngắn tiếng Việt. Hãy nhìn kỹ ảnh sản phẩm, không bịa thương hiệu, thành phần, thông số, giá, công dụng y tế, kết quả tuyệt đối hoặc ưu đãi không thấy trong ảnh. Viết kịch bản đúng ${duration} giây gồm đúng ${sceneCount} cảnh. Tổng lời thoại nên khoảng ${Math.round(duration * 2.1)}–${Math.round(duration * 2.7)} từ, câu ngắn, dễ nói và dễ đồng bộ khẩu hình. Mở đầu có hook, giữa video trình diễn sản phẩm, cuối có lời mời tìm hiểu nhẹ nhàng. Mỗi cảnh phải có hành động thật và góc máy khác nhau nhưng vẫn giữ cùng nhân vật, sản phẩm và bối cảnh. Chỉ trả JSON theo schema.` }] },
    generationConfig: {
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        required: ["productName", "title", "concept", "voiceDirection", "scenes"],
        properties: {
          productName: { type: "STRING" },
          title: { type: "STRING" },
          concept: { type: "STRING" },
          voiceDirection: { type: "STRING" },
          scenes: { type: "ARRAY", items: { type: "OBJECT", required: ["purpose", "visual", "action", "camera", "dialogue"], properties: { purpose: { type: "STRING" }, visual: { type: "STRING" }, action: { type: "STRING" }, camera: { type: "STRING" }, dialogue: { type: "STRING" } } } }
        }
      },
      temperature: 0.75
    }
  };

  return new Promise((resolve, reject) => {
    const req = https.request(url, { method: "POST", headers: { "Content-Type": "application/json" } }, res => {
      let data = "";
      res.on("data", chunk => { data += chunk; });
      res.on("end", () => {
        if (res.statusCode !== 200) return reject(new Error(`Gemini HTTP ${res.statusCode}: ${data.slice(0, 500)}`));
        try {
          const payload = JSON.parse(data);
          const text = payload.candidates?.[0]?.content?.parts?.[0]?.text;
          if (!text) throw new Error("Gemini không trả nội dung kịch bản");
          resolve(JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")));
        } catch (error) { reject(new Error(`Không đọc được kịch bản Gemini: ${error.message}`)); }
      });
    });
    req.on("error", reject);
    req.setTimeout(45000, () => req.destroy(new Error("Gemini viết kịch bản quá 45 giây")));
    req.write(JSON.stringify(body));
    req.end();
  });
}

async function generateAdScript(options = {}) {
  if (!options.apiKey) throw new Error("Chưa có Gemini API key");
  const models = Array.from(new Set([options.model || "gemini-2.5-flash", "gemini-2.5-flash", "gemini-3.5-flash-lite"]));
  let lastError;
  for (const model of models) {
    try {
      const raw = await callGemini({ ...options, model });
      return { ...validateScript(raw, options), provider: `gemini:${model}` };
    } catch (error) { lastError = error; }
  }
  throw lastError || new Error("Không tạo được kịch bản quảng cáo");
}

module.exports = { validateScript, buildMuseTalkingPrompt, generateAdScript };
