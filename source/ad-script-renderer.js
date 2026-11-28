"use strict";

(() => {
  const $ = id => document.getElementById(id);
  let products = [];
  let character = "";
  let results = [];
  const previews = new Map();
  const viralTemplates = {
    auto: {
      style: "Review tự nhiên, đáng tin",
      hint: "AI xem ảnh rồi chọn format có khả năng trình diễn sản phẩm rõ nhất.",
      idea: "Tự nhận diện loại sản phẩm và chọn MỘT format phù hợp nhất trong các dạng: vấn đề–giải pháp, review thật, trước–sau, unbox, POV, so sánh, demo thỏa mãn, thử thách hoặc hướng dẫn. Hook rõ trong 2 giây đầu, trình diễn sản phẩm thật ở phần giữa, kết thúc bằng CTA nhẹ. Không bịa công dụng, giá, ưu đãi hoặc kết quả không thể xác minh từ ảnh."
    },
    problem_solution: {
      style: "Review tự nhiên, đáng tin",
      hint: "Mở bằng một nỗi khó chịu quen thuộc rồi cho sản phẩm xuất hiện như giải pháp.",
      idea: "Kịch bản VẤN ĐỀ → GIẢI PHÁP → KẾT QUẢ. 0–2s diễn tình huống khó chịu quen thuộc và hỏi một câu khiến người xem đồng cảm; 2–5s đưa sản phẩm vào tự nhiên; phần giữa thao tác thật, quay cận chi tiết liên quan; cuối cho thấy tình huống đã thuận tiện hơn và CTA nhẹ. Chỉ mô tả kết quả quan sát được, không cam kết tuyệt đối."
    },
    honest_review: {
      style: "Review tự nhiên, đáng tin",
      hint: "Giống lời chia sẻ thật: điểm thích nhất, cách dùng và người phù hợp.",
      idea: "Kịch bản REVIEW THẬT như người dùng tự quay. Hook: ‘Mình dùng thử món này và đây là điều mình để ý nhất’. Nói ngắn gọn 2–3 điểm nhìn thấy hoặc trải nghiệm được, vừa nói vừa thao tác sản phẩm, nêu rõ hợp với tình huống/người dùng nào. Giọng gần gũi, không khen quá đà, kết bằng lời mời xem thông tin sản phẩm."
    },
    before_after: {
      style: "Quảng cáo năng động",
      hint: "Đối chiếu trực quan trước và sau; chỉ dùng khi ảnh cho phép minh họa trung thực.",
      idea: "Kịch bản TRƯỚC–SAU trực quan. Mở bằng khung ‘trước’ thể hiện vấn đề; dùng sản phẩm ngay trên màn hình; chuyển cảnh rõ sang ‘sau’ và đặt hai trạng thái cạnh nhau để người xem tự thấy khác biệt. Không bịa hiệu quả, không chỉnh sửa gây hiểu lầm và không dùng với công dụng không thể nhìn thấy."
    },
    unboxing: {
      style: "Kể chuyện trải nghiệm",
      hint: "Mở hộp, phản ứng đầu tiên, soi chi tiết rồi thử dùng.",
      idea: "Kịch bản UNBOX & FIRST IMPRESSION. Mở đầu bằng gói hàng/sản phẩm còn nguyên và một câu tò mò; mở hộp có chuyển động rõ; quay cận chất liệu, kích thước, chi tiết nổi bật nhìn thấy trong ảnh; thử dùng ngay; kết bằng nhận xét đầu tiên trung thực và CTA nhẹ."
    },
    wish_knew: {
      style: "Kể chuyện trải nghiệm",
      hint: "Hook tò mò ‘Ước gì biết sớm hơn’, sau đó chứng minh bằng thao tác thật.",
      idea: "Kịch bản ‘ƯỚC GÌ MÌNH BIẾT MÓN NÀY SỚM HƠN’. Mở bằng câu hook này gắn với một tình huống đời thường; giải thích ngắn vì sao; trình diễn 2 thao tác cụ thể; chốt món đồ phù hợp với ai và CTA mềm. Không nói đây là xu hướng/bán chạy nếu không có dữ liệu."
    },
    three_reasons: {
      style: "Quảng cáo năng động",
      hint: "Ba lý do ngắn, mỗi lý do có một cảnh minh họa riêng.",
      idea: "Kịch bản ‘3 LÝ DO MÓN NÀY ĐÁNG CHÚ Ý’. Hook công bố con số 3; mỗi lý do phải là một đặc điểm nhìn thấy hoặc thao tác kiểm chứng được và có góc máy riêng; lý do mạnh nhất để cuối; kết bằng câu hỏi gợi tương tác và CTA nhẹ."
    },
    pov_situation: {
      style: "Hài hước, gần gũi",
      hint: "Đặt sản phẩm trong một tình huống POV quen thuộc, như một video đời thường.",
      idea: "Kịch bản POV ĐỜI THƯỜNG. Mở chữ/thoại ‘POV: khi bạn…’ với tình huống đúng ngữ cảnh sản phẩm; nhân vật gặp rắc rối nhỏ; sản phẩm xuất hiện tự nhiên và được dùng thật; phản ứng cuối vui nhưng không lố; CTA ngắn như lời chia sẻ, không bán hàng cứng."
    },
    comparison: {
      style: "Chuyên gia giải thích",
      hint: "So cách cũ với cách dùng sản phẩm, tránh hạ thấp thương hiệu khác.",
      idea: "Kịch bản SO SÁNH CÁCH CŨ ↔ CÁCH MỚI. Dùng màn hình chia đôi hoặc hai cảnh liên tiếp cùng một nhiệm vụ; bên cũ thể hiện bất tiện, bên dùng sản phẩm thể hiện quy trình rõ hơn; zoom vào điểm khác biệt có thể nhìn thấy. Không nêu tên hoặc công kích đối thủ, không bịa số liệu."
    },
    oddly_satisfying: {
      style: "Quảng cáo năng động",
      hint: "Cận cảnh thao tác gọn, nhịp nhanh và cảm giác thỏa mãn.",
      idea: "Kịch bản ODDLY SATISFYING DEMO. Hook bằng một thao tác thị giác bắt mắt ngay 1 giây đầu; quay macro/cận cảnh các bước sử dụng có chuyển động nhịp nhàng; xen phản ứng ngắn của nhân vật; mỗi cảnh có hành động khác nhau; cuối hero shot sản phẩm và CTA tối giản."
    },
    test_challenge: {
      style: "Review tự nhiên, đáng tin",
      hint: "Đặt một bài kiểm tra an toàn và cho người xem thấy kết quả thật.",
      idea: "Kịch bản THỬ THÁCH/TEST THỰC TẾ. Mở bằng câu ‘Thử xem món này có… không’; nêu tiêu chí kiểm tra đơn giản, an toàn và có thể quan sát; thực hiện liên tục trên màn hình; quay cận kết quả; kết luận đúng với những gì vừa thấy, không phóng đại hoặc suy diễn."
    },
    storytime: {
      style: "Kể chuyện trải nghiệm",
      hint: "Một câu chuyện ngắn có mở–giữa–kết, sản phẩm là nút giải quyết tự nhiên.",
      idea: "Kịch bản STORYTIME trải nghiệm cá nhân. Mở bằng một câu thú nhận/tình huống gây tò mò; kể cực ngắn bối cảnh; đưa sản phẩm vào đúng lúc như một phần của câu chuyện; vừa kể vừa minh họa; kết bằng điều rút ra và lời mời người xem tham khảo. Không giả mạo đánh giá của người khác."
    },
    tutorial: {
      style: "Chuyên gia giải thích",
      hint: "Hướng dẫn nhanh 3 bước, rõ thao tác và kết quả từng bước.",
      idea: "Kịch bản HƯỚNG DẪN NHANH. Hook nói rõ người xem sắp học được gì; chia thành 3 bước ngắn có chữ số trên màn hình; mỗi bước quay cận tay thao tác và sản phẩm; nhắc một lưu ý an toàn nếu phù hợp; kết bằng thành phẩm/kết quả nhìn thấy và CTA lưu video hoặc xem sản phẩm."
    },
    humorous: {
      style: "Hài hước, gần gũi",
      hint: "Tiểu phẩm ngắn có tình huống, hiểu lầm nhỏ và cú chốt bằng sản phẩm.",
      idea: "Kịch bản TIỂU PHẨM HÀI NGẮN. Một nhân vật đóng hai thái độ hoặc hai nhân vật đối đáp; mở bằng hiểu lầm/vấn đề đời thường; sản phẩm tạo ra cú chuyển vui; có một câu chốt dễ nhớ nhưng không xúc phạm ai; vẫn phải quay rõ thao tác và sản phẩm, không để phần diễn lấn át thông tin chính."
    },
    gift_occasion: {
      style: "Kể chuyện trải nghiệm",
      hint: "Đặt sản phẩm trong dịp tặng quà hoặc tình huống sử dụng phù hợp.",
      idea: "Kịch bản GỢI Ý QUÀ/TÌNH HUỐNG SỬ DỤNG. Mở bằng câu hỏi ‘Chưa biết tặng gì cho…?’ hoặc một dịp cụ thể; giới thiệu sản phẩm qua cảnh chuẩn bị, trao tặng hoặc sử dụng; nhấn vào đặc điểm nhìn thấy phù hợp với dịp; kết bằng phản ứng tự nhiên và CTA nhẹ."
    }
  };

  function toast(message) {
    const element = $("toast");
    element.textContent = message;
    element.style.display = "block";
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { element.style.display = "none"; }, 4000);
  }

  function escapeHtml(value) {
    return String(value || "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  }

  async function ensurePreviews(paths) {
    const missing = [...new Set(paths.filter(Boolean))].filter(file => !previews.has(file));
    if (!missing.length) return;
    const loaded = await window.museApp.previewFiles(missing);
    loaded.forEach(item => previews.set(item.path, item));
  }

  function thumb(file, index, kind) {
    const item = previews.get(file);
    if (!item) return "";
    return `<div class="thumb"><img src="${item.dataUrl}" title="${escapeHtml(item.name)}"><button data-ad-remove-${kind}="${index}">×</button></div>`;
  }

  async function renderImages() {
    await ensurePreviews([...products, character]);
    $("adProductPreviews").innerHTML = products.map((file, index) => thumb(file, index, "product")).join("");
    $("adCharacterPreview").innerHTML = character ? thumb(character, 0, "character") : "";
    $("adProductCount").textContent = `${products.length} SP`;
    document.querySelectorAll("[data-ad-remove-product]").forEach(button => {
      button.onclick = () => { products.splice(Number(button.dataset.adRemoveProduct), 1); renderImages(); };
    });
    document.querySelectorAll("[data-ad-remove-character]").forEach(button => {
      button.onclick = () => { character = ""; renderImages(); };
    });
  }

  function renderResults() {
    $("adScriptCount").textContent = results.filter(item => item.ok).length;
    if (!results.length) {
      $("adResults").innerHTML = `<div class="script-empty"><div>🗣</div><b>Chưa có kịch bản quảng cáo</b><p>Chọn ảnh sản phẩm rồi bấm “Viết kịch bản”.</p></div>`;
      return;
    }
    $("adResults").innerHTML = results.map((item, index) => {
      const preview = previews.get(item.productImage);
      if (!item.ok) return `<article class="script-result-card error-card"><div class="script-card-title">${preview ? `<img src="${preview.dataUrl}">` : ""}<div><b>${escapeHtml(item.productImage.split(/[\\/]/).pop())}</b><p>❌ ${escapeHtml(item.error)}</p></div></div></article>`;
      const script = item.script;
      const scenes = (script.scenes || []).map((scene, sceneIndex) => `<div class="script-scene"><b>Cảnh ${sceneIndex + 1} · ${scene.start}–${scene.end}s</b><span>${escapeHtml(scene.dialogue)}</span><small>${escapeHtml(scene.action)}</small></div>`).join("");
      return `<article class="script-result-card">
        <div class="script-card-title">${preview ? `<img src="${preview.dataUrl}">` : ""}<div><b>${escapeHtml(script.title)}</b><p>${escapeHtml(script.productName)} · ${escapeHtml(script.provider || "Gemini")}</p></div><label><input class="ad-result-check" type="checkbox" data-ad-check="${index}" checked> Chọn</label></div>
        <div class="script-concept"><b>Ý tưởng:</b> ${escapeHtml(script.concept)}<br><b>Giọng:</b> ${escapeHtml(script.voiceDirection)}</div>
        <div class="script-scenes">${scenes}</div>
        <label class="script-prompt-label">Prompt gửi Muse (sửa trực tiếp được)
          <textarea class="ad-prompt-editor" data-ad-prompt="${index}" rows="12">${escapeHtml(script.musePrompt)}</textarea>
        </label>
      </article>`;
    }).join("");
    document.querySelectorAll("[data-ad-prompt]").forEach(editor => {
      editor.addEventListener("input", () => {
        const item = results[Number(editor.dataset.adPrompt)];
        if (item?.script) item.script.musePrompt = editor.value;
      });
    });
  }

  async function chooseProducts() {
    const selected = await window.museApp.chooseProductImages();
    products = [...new Set([...products, ...selected])];
    await renderImages();
  }

  function generationOptions() {
    return {
      provider: $("adProvider").value,
      model: $("adModel").value,
      idea: $("adIdea").value.trim(),
      template: $("adViralTemplate").value,
      style: $("adStyle").value,
      sceneCount: Number($("adSceneCount").value) || 4,
      duration: Number($("adDuration").value) || 20,
      productImages: products,
      characterImage: character
    };
  }

  function applyViralTemplate() {
    const template = viralTemplates[$("adViralTemplate").value] || viralTemplates.auto;
    $("adTemplateHint").textContent = template.hint;
    $("adIdea").value = template.idea;
    $("adStyle").value = template.style;
  }

  async function generateScripts() {
    if (!products.length) { toast("Hãy chọn ít nhất một ảnh sản phẩm"); return false; }
    const buttons = [$("adGenerate"), $("adGenerateTop")];
    const labels = buttons.map(button => button.textContent);
    buttons.forEach(button => { button.disabled = true; button.textContent = "⏳ AI đang đọc ảnh và viết..."; });
    try {
      const response = await window.adScriptApp.generate(generationOptions());
      results = response.results || [];
      await ensurePreviews(results.map(item => item.productImage));
      renderResults();
      const success = results.filter(item => item.ok).length;
      toast(success ? `Đã viết ${success}/${products.length} kịch bản` : (response.error || "Không tạo được kịch bản"));
      return success > 0;
    } catch (error) {
      toast(`Lỗi viết kịch bản: ${error.message}`);
      return false;
    } finally {
      buttons.forEach((button, index) => { button.disabled = false; button.textContent = labels[index]; });
    }
  }

  async function createVideos() {
    if (!results.some(item => item.ok)) {
      const generated = await generateScripts();
      if (!generated) return;
    }
    const checked = new Set([...document.querySelectorAll(".ad-result-check:checked")].map(input => Number(input.dataset.adCheck)));
    const selected = results.filter((item, index) => item.ok && checked.has(index) && item.script?.musePrompt?.trim());
    if (!selected.length) return toast("Chưa chọn kịch bản nào để tạo video");
    const duration = `${Number($("adDuration").value) || 20}s`;
    const quality = $("adQuality").value || "1K";
    const channel = $("adVideoChannel").value || "bubu";
    const channelLabel = $("adVideoChannel").selectedOptions[0]?.text || "BUBU";
    await window.museApp.addJobs(selected.map(item => ({
      prompt: item.script.musePrompt.trim(),
      productImage: item.productImage,
      characterImage: character,
      mode: "talking_ad",
      channel,
      aspect: "9:16",
      duration,
      quality,
      scriptMeta: { title: item.script.title, dialogue: item.script.fullDialogue, provider: item.script.provider }
    })));
    $("tabMuse").click();
    toast(`Đã đưa ${selected.length} video quảng cáo của kênh ${channelLabel} vào Xưởng Video`);
    if ($("adAutoRun").checked) {
      const outcome = await window.museApp.runQueue();
      if (!outcome?.ok) toast(outcome?.error || "Đã tạo job nhưng chưa thể chạy Muse");
    }
  }

  async function updateKeyStatus() {
    const status = await window.adScriptApp.getApiKeyStatus();
    $("adMaskedKey").textContent = status.configured ? `Đã lưu ${status.maskedKey || ""}` : "Chưa lưu key";
    $("adKeyStatus").textContent = status.configured ? "Gemini: Sẵn sàng" : "Gemini: Chưa có API key";
  }

  $("adChooseProducts").onclick = event => { event.stopPropagation(); chooseProducts(); };
  $("adViralTemplate").onchange = applyViralTemplate;
  $("adChooseCharacter").onclick = async () => { character = await window.museApp.chooseCharacterImage(); await renderImages(); };
  $("adGenerate").onclick = $("adGenerateTop").onclick = generateScripts;
  $("adCreateVideos").onclick = $("adCreateVideosTop").onclick = createVideos;
  $("adClearResults").onclick = () => { results = []; renderResults(); toast("Đã xóa kết quả kịch bản khỏi màn hình"); };
  $("adSaveKey").onclick = async () => {
    const apiKey = $("adApiKey").value.trim();
    if (!apiKey) return toast("Hãy dán Gemini API key");
    const saved = await window.adScriptApp.saveApiKey(apiKey);
    if (!saved.ok) return toast(saved.error || "Không lưu được API key");
    const tested = await window.adScriptApp.testApiKey(apiKey);
    toast(tested.ok ? "Đã lưu và kiểm tra Gemini API key thành công" : (tested.error || "Key đã lưu nhưng kiểm tra thất bại"));
    if (tested.ok) $("adApiKey").value = "";
    await updateKeyStatus();
  };

  const drop = $("adProductDrop");
  ["dragenter", "dragover"].forEach(name => drop.addEventListener(name, event => { event.preventDefault(); drop.classList.add("drag"); }));
  ["dragleave", "drop"].forEach(name => drop.addEventListener(name, event => { event.preventDefault(); drop.classList.remove("drag"); }));
  drop.addEventListener("drop", event => {
    const files = [...event.dataTransfer.files].map(file => file.path).filter(file => /\.(png|jpe?g|webp)$/i.test(file || ""));
    products = [...new Set([...products, ...files])];
    renderImages();
  });

  updateKeyStatus().catch(() => {});
  applyViralTemplate();
  renderImages();
  renderResults();
})();
