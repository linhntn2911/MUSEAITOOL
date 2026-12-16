"use strict";

(() => {
  const $ = id => document.getElementById(id);
  let products = [];
  const productInfoByPath = {};
  let character = "";
  let results = [];
  const previews = new Map();
  const viralTemplates = {
    auto: {
      style: "Review tự nhiên, đáng tin",
      hint: "AI xem ảnh rồi chọn thể loại sử dụng sản phẩm trực quan nhất, không lời giới thiệu.",
      idea: "Tự nhận diện loại sản phẩm và dựng kịch bản người dùng trực tiếp cầm, mở và sử dụng sản phẩm trong đời thường, KHÔNG cần lời nói giới thiệu hay CTA miệng. Tập trung vào thao tác thật, nhiều góc quay đa dạng và phản ứng hài lòng tự nhiên."
    },
    daily_routine: {
      style: "Kể chuyện trải nghiệm",
      hint: "Lồng ghép sản phẩm vào nhịp sinh hoạt sáng/tối tự nhiên hằng ngày.",
      idea: "Kịch bản NHỊP SỐNG HẰNG NGÀY (Daily Routine, không lời giới thiệu). Theo chân nhân vật trong sinh hoạt buổi sáng hoặc buổi tối ở nhà, lấy sản phẩm ra sử dụng đúng lúc như một thói quen tự nhiên qua nhiều góc máy mượt mà."
    },
    problem_solution: {
      style: "Review tự nhiên, đáng tin",
      hint: "Mở bằng tình huống bất tiện quen thuộc rồi người dùng lấy sản phẩm ra xử lý ngay.",
      idea: "Kịch bản VẤN ĐỀ → DÙNG SẢN PHẨM → KẾT QUẢ (không lời thoại giới thiệu). Mở đầu bằng tình huống bất tiện đời thường; nhân vật lấy sản phẩm ra thao tác trực tiếp qua các cảnh cận; kết thúc gọn gàng, thuận tiện và thoải mái."
    },
    pov_first_person: {
      style: "Hài hước, gần gũi",
      hint: "Góc nhìn thứ nhất (POV) như chính người xem đang cầm và dùng sản phẩm.",
      idea: "Kịch bản POV GÓC NHÌN THỨ NHẤT (không lời nói giới thiệu). Đặt camera ở góc nhìn của chính người dùng: hai tay đưa vào khung hình cầm sản phẩm, mở ra, thao tác sử dụng trực tiếp trong sinh hoạt đời thường."
    },
    asmr_closeup: {
      style: "Quảng cáo năng động",
      hint: "Quay siêu cận các thao tác tay, mở nắp, đặt chạm và âm thanh thật tự nhiên.",
      idea: "Kịch bản ASMR CẬN CẢNH (không lời nói giới thiệu). Quay macro/cận cảnh bàn tay thao tác mở, chạm, xoay, sử dụng sản phẩm nhịp nhàng với ánh sáng sạch đẹp, giữ âm thanh thao tác môi trường tự nhiên."
    },
    unboxing_first_use: {
      style: "Kể chuyện trải nghiệm",
      hint: "Mở hộp/bao bì lần đầu, soi chi tiết cận cảnh rồi dùng thử ngay.",
      idea: "Kịch bản MỞ HỘP & DÙNG THỬ NGAY (không lời thoại giới thiệu). Mở đầu bằng sản phẩm còn nguyên vẹn; mở hộp/nắp với chuyển động rõ; quay cận chất liệu, kích thước, chi tiết nổi bật; trực tiếp dùng thử ngay tại chỗ."
    },
    before_after: {
      style: "Quảng cáo năng động",
      hint: "Đối chiếu trực quan trạng thái trước và sau khi sử dụng sản phẩm.",
      idea: "Kịch bản TRƯỚC–SAU TRỰC QUAN (không lời giới thiệu). Mở bằng khung hình ‘trước’ chưa dùng sản phẩm; người dùng thao tác sử dụng sản phẩm thực tế qua nhiều góc quay; chuyển sang trạng thái ‘sau’ rõ ràng để người xem tự thấy hiệu quả."
    },
    step_by_step: {
      style: "Chuyên gia giải thích",
      hint: "Trình diễn quy trình sử dụng từng bước rõ ràng chỉ bằng thao tác tay.",
      idea: "Kịch bản QUY TRÌNH TỪNG BƯỚC (không lời thoại giới thiệu). Chia thành từng bước sử dụng nối tiếp nhau: chuẩn bị, mở/lắp đặt, thao tác sử dụng chính và kết quả sau khi dùng, mỗi bước một góc quay khác nhau."
    },
    oddly_satisfying: {
      style: "Quảng cáo năng động",
      hint: "Cận cảnh thao tác sử dụng gọn gàng, nhịp nhanh và cảm giác đã mắt.",
      idea: "Kịch bản THAO TÁC MƯỢT MÀ ĐÃ MẮT (không lời nói giới thiệu). Cắt cảnh nhịp nhanh, quay cận những chuyển động trơn tru, gọn gàng khi sử dụng sản phẩm và kết bằng hero shot sản phẩm hoàn chỉnh."
    },
    stress_test: {
      style: "Review tự nhiên, đáng tin",
      hint: "Cho người dùng kiểm chứng trực tiếp độ chắc chắn / hiệu năng thực tế.",
      idea: "Kịch bản THỬ NGHIỆM THỰC TẾ (không lời thoại giới thiệu). Người dùng trực tiếp kiểm tra và sử dụng sản phẩm trong tình huống thực tế (độ chắc, độ vừa vặn, thao tác liên tục), quay cận kết quả quan sát được."
    },
    old_vs_new: {
      style: "Chuyên gia giải thích",
      hint: "Đối chiếu cách làm cũ lỉnh kỉnh và lúc sử dụng sản phẩm gọn gàng.",
      idea: "Kịch bản SO SÁNH CÁCH CŨ ↔ KHI DÙNG SẢN PHẨM (không lời thoại giới thiệu). Cảnh đầu thể hiện sự bất tiện khi làm theo cách cũ; cảnh sau người dùng sử dụng sản phẩm nhanh gọn, tiện lợi hơn."
    },
    multi_scene_lifestyle: {
      style: "Kể chuyện trải nghiệm",
      hint: "Sử dụng sản phẩm linh hoạt ở nhiều không gian khác nhau trong ngày.",
      idea: "Kịch bản ĐA BỐI CẢNH ĐỜI THƯỜNG (không lời giới thiệu). Người dùng sử dụng cùng một sản phẩm ở nhiều không gian nối tiếp: tại nhà, trên bàn làm việc và khi ra ngoài, giữ đồng nhất nhân vật và sản phẩm."
    },
    busy_quick_fix: {
      style: "Quảng cáo năng động",
      hint: "Tình huống đang vội nhưng dùng sản phẩm xử lý nhanh gọn trong vài giây.",
      idea: "Kịch bản TÌNH HUỐNG BẬN RỘN XỬ LÝ NHANH (không lời thoại giới thiệu). Nhân vật đang vội chuẩn bị ra ngoài hoặc xử lý việc gấp, lấy sản phẩm ra thao tác nhanh gọn, dứt khoát và hoàn tất nhẹ nhàng."
    },
    aesthetic_cinematic: {
      style: "Kể chuyện trải nghiệm",
      hint: "Góc quay nghệ thuật, ánh sáng đẹp, chuyển động chậm tôn dáng sản phẩm.",
      idea: "Kịch bản QUAY NGHỆ THUẬT TÔN CHI TIẾT (không lời nói giới thiệu). Ánh sáng tự nhiên ấm áp, chuyển động tay chậm rãi tinh tế khi cầm và sử dụng sản phẩm, camera lướt mượt qua các góc nghiêng 3/4 và cận cảnh."
    },
    detail_macro: {
      style: "Chuyên gia giải thích",
      hint: "Soi sát chất liệu, đường nét, khớp nối và cơ chế hoạt động khi dùng.",
      idea: "Kịch bản SOI CẬN CẢNH CHI TIẾT & CƠ CHẾ (không lời thoại giới thiệu). Tập trung nhiều góc macro/close-up cho thấy chất liệu, bề mặt, nắp/khớp/nút bấm và cách sản phẩm vận hành khi bàn tay thao tác."
    },
    couple_family: {
      style: "Hài hước, gần gũi",
      hint: "Đặt sản phẩm trong khoảnh khắc sinh hoạt cùng người thân / gia đình.",
      idea: "Kịch bản TRẢI NGHIỆM CÙNG GIA ĐÌNH / NGƯỜI THÂN (không lời nói giới thiệu). Nhân vật chính sử dụng sản phẩm trong không gian gia đình ấm cúng, chia sẻ hoặc dùng chung một cách tự nhiên, vui vẻ."
    },
    office_study: {
      style: "Review tự nhiên, đáng tin",
      hint: "Góc bàn làm việc, văn phòng hoặc bàn học sử dụng sản phẩm hằng ngày.",
      idea: "Kịch bản GÓC LÀM VIỆC / HỌC TẬP (không lời thoại giới thiệu). Nhân vật ngồi tại bàn làm việc hoặc góc học tập gọn gàng, cầm và sử dụng sản phẩm trực tiếp xen kẽ các góc quay bàn tay và toàn cảnh bàn."
    },
    travel_outdoor: {
      style: "Quảng cáo năng động",
      hint: "Mang sản phẩm theo khi đi chơi, di chuyển hoặc hoạt động ngoài trời.",
      idea: "Kịch bản MANG THEO RA NGOÀI / DU LỊCH (không lời thoại giới thiệu). Nhân vật cho sản phẩm vào túi/balo, mang ra ngoài trời hoặc quán cà phê và lấy ra sử dụng thực tế trong ánh sáng tự nhiên."
    },
    humorous_situation: {
      style: "Hài hước, gần gũi",
      hint: "Tình huống vui nhẹ nhàng, biểu cảm hài hước khi dùng sản phẩm.",
      idea: "Kịch bản TÌNH HUỐNG HÀI NHẸ KHI SỬ DỤNG (không lời thoại giới thiệu). Nhân vật loay hoay với rắc rối nhỏ rồi dùng sản phẩm giải quyết gọn ơ, biểu cảm hài hước tự nhiên nhưng vẫn quay rõ thao tác sản phẩm."
    },
    gift_surprise: {
      style: "Kể chuyện trải nghiệm",
      hint: "Trao tặng bất ngờ rồi người nhận mở ra sử dụng ngay tại chỗ.",
      idea: "Kịch bản QUÀ TẶNG BẤT NGỜ & DÙNG NGAY (không lời nói giới thiệu). Cảnh trao nhận sản phẩm đầy bất ngờ, người nhận hào hứng mở ra xem cận cảnh và sử dụng thử ngay với nụ cười hài lòng."
    },
    factory_table: {
      style: "Người dẫn quảng cáo trực tiếp",
      hint: "Người dẫn đứng trong xưởng, sản phẩm đặt trên bàn; Gemini viết lời thoại giới thiệu đúng công dụng nhìn thấy.",
      idea: "Kịch bản QUẢNG CÁO TẠI XƯỞNG: một người dẫn đứng sau bàn trong xưởng sản xuất/đóng gói sạch sẽ, sáng rõ. Sản phẩm đặt trên bàn ở tiền cảnh. Người dẫn nói tiếng Việt theo 4 nhịp: hook 0–3s, giới thiệu hình dáng/bao bì 3–8s, nói công dụng và cách dùng thực tế 8–15s, chốt lợi ích và CTA mềm 15–20s. Chỉ nói thông tin có căn cứ từ ảnh sản phẩm và không bịa giá, khuyến mãi, chứng nhận hay công dụng y tế. Bắt buộc có chuyển động thật của người dẫn, bàn tay và camera; không dùng ảnh tĩnh zoom/pan."
    },
    factory_review: {
      style: "Review tự nhiên, đáng tin",
      hint: "Review ngay trên dây chuyền sản xuất: thấy xưởng, công nhân và sản phẩm mẫu đúng ảnh.",
      idea: "Kịch bản CÔNG XƯỞNG REVIEW có LỜI THOẠI BẮT BUỘC: quay dọc 9:16 trong nhà xưởng sạch và sáng có dây chuyền đang chạy. Người review đứng tiền cảnh cạnh băng chuyền, nói trực tiếp bằng tiếng Việt với hook ‘đang có mặt tại xưởng’, sau đó giới thiệu tên/đặc điểm nhìn thấy, công dụng được cung cấp, cách dùng và CTA mềm. Cầm đúng sản phẩm mẫu, camera chuyển wide → medium → close-up nhãn → hero shot. Các sản phẩm phía sau chỉ là bản sao cùng SKU. Không bịa chứng nhận, nguồn gốc, hàng thật 100%, giá hay công dụng ngoài thông tin được cung cấp; phải có chuyển động thật của người, dây chuyền và camera."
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
      if (!item.ok) return `<article class="script-result-card error-card"><div class="script-card-title">${preview ? `<img src="${preview.dataUrl}">` : ""}<div><b>${escapeHtml(item.productImage.split(/[\\/]/).pop())}</b><p>❌ ${escapeHtml(item.error)}</p></div><button class="secondary" data-ad-retry="${index}">↻ Viết lại</button></div></article>`;
      const script = item.script;
      const scenes = (script.scenes || []).map((scene, sceneIndex) => `<div class="script-scene"><b>Cảnh ${sceneIndex + 1} · ${scene.start}–${scene.end}s</b><span>${escapeHtml(scene.dialogue || scene.action)}</span><small>${escapeHtml(scene.dialogue ? scene.action : `${scene.visual} · ${scene.camera}`)}</small></div>`).join("");
      const metaParts = [script.productName, script.productCategory, script.selectedFormat, script.provider || "Gemini"].filter(Boolean);
      return `<article class="script-result-card">
        <div class="script-card-title">${preview ? `<img src="${preview.dataUrl}">` : ""}<div><b>${escapeHtml(script.title)}</b><p>${escapeHtml(metaParts.join(" · "))}</p></div><label><input class="ad-result-check" type="checkbox" data-ad-check="${index}" checked> Chọn</label></div>
        <div class="script-concept"><b>Ý tưởng:</b> ${escapeHtml(script.concept)}${script.realUsageProtocol ? `<br><b>Cách dùng chuẩn:</b> ${escapeHtml(script.realUsageProtocol)}` : ""}${script.fullDialogue ? `<br><b>Giọng:</b> ${escapeHtml(script.voiceDirection)}` : `<br><b>Hình thức:</b> Chỉ sử dụng sản phẩm (không lời giới thiệu)`}</div>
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
    document.querySelectorAll("[data-ad-retry]").forEach(btn => {
      btn.onclick = async () => {
        const idx = Number(btn.dataset.adRetry);
        const item = results[idx];
        if (!item?.productImage) return;
        btn.disabled = true;
        btn.textContent = "⏳ Đang thử lại...";
        try {
          const opts = generationOptions();
          opts.productImages = [item.productImage];
          const res = await window.adScriptApp.generate(opts);
          if (res?.results?.[0]) results[idx] = res.results[0];
          await ensurePreviews([item.productImage]);
          renderResults();
          toast(results[idx]?.ok ? "Đã viết lại kịch bản thành công" : (results[idx]?.error || "Thử lại thất bại"));
        } catch (err) {
          btn.disabled = false;
          btn.textContent = "↻ Viết lại";
          toast(`Lỗi viết lại: ${err.message}`);
        }
      };
    });
  }

  async function chooseProducts() {
    const selected = await window.museApp.chooseProductImages();
    products = [...new Set([...products, ...selected])];
    await renderImages();
  }

  async function importProductLinks() {
    const raw = $("adProductLinks").value || "";
    const links = raw.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
    if (!links.length) return toast("Hãy nhập ít nhất một link sản phẩm");
    $("adProductLinkStatus").textContent = "Đang tải ảnh và đọc thông tin sản phẩm...";
    const response = await window.museApp.importProductLinks(links);
    if (!response?.products?.length) {
      $("adProductLinkStatus").textContent = response?.error || "Không nhận được sản phẩm từ link";
      return toast(response?.error || "Không nhận được sản phẩm từ link");
    }
    response.products.forEach(item => {
      if (item.imagePath) productInfoByPath[item.imagePath] = item.productInfo || { title: item.title || "", description: item.description || "", sourceLink: item.link || "" };
    });
    products = [...new Set([...products, ...response.products.map(item => item.imagePath).filter(Boolean)])];
    await renderImages();
    $("adProductLinkStatus").textContent = `Đã nhận ${response.products.length} sản phẩm kèm tên, mô tả và công dụng.`;
    toast("Đã thêm sản phẩm từ link; bấm Viết kịch bản để Gemini dùng hồ sơ này.");
  }

  function generationOptions() {
    return {
      provider: $("adProvider").value,
      model: $("adModel").value,
      idea: $("adIdea").value.trim(),
      template: $("adViralTemplate").value,
      style: $("adStyle").value,
      sceneCount: Number($("adSceneCount").value) || 6,
      duration: Number($("adDuration").value) || 20,
      productImages: products,
      productInfos: products.map(file => productInfoByPath[file] || null),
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
      productInfo: productInfoByPath[item.productImage] || null,
      characterImage: character,
      mode: "talking_ad",
      channel,
      channelLabel,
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
  $("adResolveProductLinks").onclick = importProductLinks;
  $("adOpenProductLinksArchive").onclick = async () => {
    const links = ($("adProductLinks").value || "").match(/https?:\/\/[^\s"'<>]+/gi) || [];
    const res = await window.museApp?.openProductLinksArchive?.(links);
    if (res?.locked) toast(res.error || "Hãy đóng file tong-hop-link-sp.csv đang mở rồi bấm lại.");
    else if (res?.ok) toast(`Đã mở file tổng hợp link SP (${res.count || 0} link)`);
    else toast(res?.error || "Không mở được file tổng hợp link SP");
  };
  let linkSaveTimer = null;
  $("adProductLinks").addEventListener("input", () => {
    clearTimeout(linkSaveTimer);
    linkSaveTimer = setTimeout(() => {
      const links = ($("adProductLinks").value || "").match(/https?:\/\/[^\s"'<>]+/gi) || [];
      if (links.length) window.museApp?.saveProductLinksArchive?.(links).catch(() => {});
    }, 250);
  });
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
