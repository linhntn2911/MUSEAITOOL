"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { TEMPLATE_BLUEPRINTS, validateScript, buildMuseTalkingPrompt } = require("../../source/services/ad-script-generator");
const { MuseController, outputInfoForMode, outputInfoForChannel } = require("../../source/muse");

test("normalizes an advertisement into exact timed scenes and Muse prompt", () => {
  const script = validateScript({
    productName: "Bình nước",
    title: "Một món đồ tiện mỗi ngày",
    concept: "Nhân vật dùng thử và nói cảm nhận",
    voiceDirection: "Nữ trẻ, tự nhiên",
    scenes: [
      { dialogue: "Bạn cũng hay quên uống nước chứ?", action: "Cầm sản phẩm lên" },
      { dialogue: "Mình thích thiết kế gọn như thế này.", action: "Xoay sản phẩm" },
      { dialogue: "Mang theo đi học hay đi làm đều tiện.", action: "Cho vào túi" },
      { dialogue: "Bạn có thể xem thêm nếu đang cần nhé.", action: "Hero shot" }
    ]
  }, { duration: 20, sceneCount: 4 });
  assert.equal(script.scenes.length, 4);
  assert.deepEqual(script.scenes.map(scene => [scene.start, scene.end]), [[0, 5], [5, 10], [10, 15], [15, 20]]);
  assert.match(script.musePrompt, /TALKING_AD_MODE/);
  assert.match(script.musePrompt, /Lời thoại chính xác/);
  assert.match(script.musePrompt, /khẩu hình/i);
  assert.match(script.musePrompt, /đúng 20 giây/);
});

test("talking advertisement mode injects presenter speech and lip-sync rules", () => {
  const controller = new MuseController({ dataDir: ".", downloadDir: "." });
  const approved = buildMuseTalkingPrompt(validateScript({ scenes: [{ dialogue: "Xin chào" }, {}, {}, {}] }, { duration: 20, sceneCount: 4 }), { duration: 20 });
  const prompt = controller.buildVideoPrompt({ mode: "talking_ad", duration: "20s", productImage: "product.jpg", characterImage: "person.jpg", prompt: approved });
  assert.equal(controller.isTalkingAd({ mode: "talking_ad" }), true);
  assert.match(prompt, /MANDATORY TALKING AD PERFORMANCE & AUDIO/);
  assert.match(prompt, /accurate lip synchronization/);
  assert.doesNotMatch(prompt, /SILENT OUTPUT/);
});

test("product usage script mode omits spoken introduction and lip-sync rules", () => {
  const controller = new MuseController({ dataDir: ".", downloadDir: "." });
  const script = validateScript({
    productName: "Bình nước",
    title: "Trải nghiệm dùng bình nước",
    scenes: [
      { action: "Mở nắp bình nước", dialogue: "" },
      { action: "Rót nước vào bình", dialogue: "" },
      { action: "Cầm bình uống nước tự nhiên", dialogue: "" },
      { action: "Đặt bình lên bàn làm việc", dialogue: "" }
    ]
  }, { duration: 20, sceneCount: 4 });
  assert.equal(script.fullDialogue, "");
  assert.match(script.musePrompt, /KHÔNG có lời nói giới thiệu/);
  assert.doesNotMatch(script.musePrompt, /\[PRODUCT_USAGE_MODE/);
  assert.match(script.musePrompt, /Giữ nguyên sản phẩm & không bịa chi tiết/);
  assert.doesNotMatch(script.musePrompt, /Lời thoại chính xác/);

  const prompt = controller.buildVideoPrompt({ mode: "talking_ad", duration: "20s", productImage: "product.jpg", characterImage: "person.jpg", prompt: script.musePrompt });
  assert.equal(controller.isProductUsage({ prompt: script.musePrompt }), true);
  assert.equal(controller.isTalkingAd({ mode: "talking_ad", prompt: script.musePrompt }), false);
  assert.match(prompt, /Hãy làm cho tôi một video mới dài đúng 20 giây/);
  assert.doesNotMatch(prompt, /\[FRESH PRODUCTION REQUEST/);
  assert.doesNotMatch(prompt, /MVF-/);
  assert.match(prompt, /Giữ chính xác 100% hình dáng 3D/);
  assert.match(prompt, /Cảnh 1 \(0-5s\)/);
  assert.match(prompt, /Cảnh 4 \(15-20s\)/);
  assert.match(prompt, /Mở nắp bình nước/);
  assert.match(prompt, /Đặt bình lên bàn làm việc/);
  assert.doesNotMatch(prompt, /MANDATORY TALKING AD PERFORMANCE & AUDIO/);
});

test("supports higher scene counts up to 12 scenes for multi-angle cuts", () => {
  const script = validateScript({
    productName: "Bình nước",
    scenes: Array.from({ length: 8 }, (_, idx) => ({ action: `Thao tác ${idx + 1}`, dialogue: "" }))
  }, { duration: 20, sceneCount: 8 });
  assert.equal(script.scenes.length, 8);
  assert.equal(script.scenes[0].start, 0);
  assert.equal(script.scenes[7].end, 20);
  assert.match(script.musePrompt, /gồm 8 cảnh nối tiếp/);
});

test("each script template produces a distinct Muse prompt with strong product presence", () => {
  const controller = new MuseController({ dataDir: ".", downloadDir: "." });
  const keys = Object.keys(TEMPLATE_BLUEPRINTS);
  assert.ok(keys.length >= 20);
  const prompts = new Set(keys.map(template => {
    const script = validateScript({ productName: "Sản phẩm bất kỳ", scenes: [{}, {}, {}, {}, {}, {}] }, { duration: 20, sceneCount: 6, template });
    assert.match(script.musePrompt, /90–100% thời lượng video/);
    return script.musePrompt;
  }));
  assert.equal(prompts.size, keys.length);

  const sample = validateScript({
    visibleParts: "Thân chai nhựa cong, nắp vặn xanh, nhãn mặt trước",
    realUsageProtocol: "Mở nắp, xịt lượng vừa đủ quanh thành bồn cầu, dùng cọ chà sạch rồi xả nước",
    scenes: [{}, {}, {}, {}, {}, {}]
  }, { duration: 20, sceneCount: 6, template: "asmr_closeup" });
  assert.match(sample.musePrompt, /không gian sáng sủa/);
  assert.match(sample.musePrompt, /người Châu Á/);
  assert.match(sample.musePrompt, /Chỉ tái hiện đúng các bộ phận thật/);
  assert.match(sample.musePrompt, /Làm đúng quy trình ngoài đời/);
  const musePrompt = controller.buildVideoPrompt({ mode: "talking_ad", duration: "20s", productImage: "product.jpg", prompt: sample.musePrompt });
  assert.match(musePrompt, /không gian sáng sủa/);
  assert.match(musePrompt, /người Châu Á/);
  assert.match(musePrompt, /Tuyệt đối không nhân đôi sản phẩm/);
  assert.match(musePrompt, /Cảnh 6 \(16.7-20s\)/);
  assert.match(musePrompt, /nếu phần nào không rõ cách dùng thì chỉ quay xung quanh sản phẩm/);
  assert.match(musePrompt, /Thân chai nhựa cong, nắp vặn xanh, nhãn mặt trước/);
  assert.match(musePrompt, /dùng cọ chà sạch rồi xả nước/);

  const legacyPrompt = "[PRODUCT_USAGE_MODE — VIDEO NGƯỜI DÙNG SỬ DỤNG SẢN PHẨM, KHÔNG LỜI GIỚI THIỆU]\n[KHÓA CỨNG SẢN PHẨM]\nHành động sử dụng: Rửa rau củ bằng bộ rổ 6 món.";
  const cleanedLegacy = controller.buildVideoPrompt({ mode: "talking_ad", duration: "20s", productImage: "product.jpg", prompt: legacyPrompt });
  assert.doesNotMatch(cleanedLegacy, /\[PRODUCT_USAGE_MODE/);
  assert.doesNotMatch(cleanedLegacy, /\[KHÓA CỨNG/);
  assert.doesNotMatch(cleanedLegacy, /MVF-/);
  assert.match(cleanedLegacy, /Rửa rau củ bằng bộ rổ 6 món/);
});

test("generated videos are routed into a separate folder for every mode", () => {
  assert.deepEqual(outputInfoForMode("fashion"), { prefix: "thoi-trang", folder: "thoi-trang" });
  assert.deepEqual(outputInfoForMode("household"), { prefix: "gia-dung", folder: "gia-dung" });
  assert.deepEqual(outputInfoForMode("store"), { prefix: "cua-hang", folder: "cua-hang" });
  assert.deepEqual(outputInfoForMode("pet"), { prefix: "thucung", folder: "thu-cung" });
  assert.deepEqual(outputInfoForMode("talking_ad"), { prefix: "quangcao-noi", folder: "quang-cao-noi" });
});

test("generated videos are isolated by TikTok channel folder", () => {
  assert.deepEqual(outputInfoForChannel("bubu"), { id: "bubu", label: "BUBU", folder: "BUBU" });
  assert.deepEqual(outputInfoForChannel("muagicungtien"), { id: "muagicungtien", label: "Muagicungtien", folder: "Muagicungtien" });
  assert.deepEqual(outputInfoForChannel("acc-1795074222313-i6ea", "Kênh TikTok #1"), {
    id: "acc-1795074222313-i6ea",
    label: "Kênh TikTok #1",
    folder: "Kênh TikTok #1"
  });
  assert.deepEqual(outputInfoForChannel("acc-1795074490163-oogn", "Kênh TikTok #2"), {
    id: "acc-1795074490163-oogn",
    label: "Kênh TikTok #2",
    folder: "Kênh TikTok #2"
  });
  assert.equal(outputInfoForChannel("").folder, "BUBU");
});
