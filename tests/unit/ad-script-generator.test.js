"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { validateScript, buildMuseTalkingPrompt } = require("../../source/services/ad-script-generator");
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
  assert.equal(outputInfoForChannel("unknown").folder, "BUBU");
});
