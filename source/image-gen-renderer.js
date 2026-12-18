"use strict";

(function () {
  const SHELL_KEY = "mvf_sidebar_collapsed";
  const shell = document.getElementById("appShell");
  const btnToggle = document.getElementById("btnToggleSidebar");

  if (shell && btnToggle) {
    if (localStorage.getItem(SHELL_KEY) === "1") {
      shell.classList.add("sidebar-collapsed");
    }
    btnToggle.addEventListener("click", () => {
      const collapsed = shell.classList.toggle("sidebar-collapsed");
      localStorage.setItem(SHELL_KEY, collapsed ? "1" : "0");
    });
  }

  document.getElementById("btnRelaunchApp")?.addEventListener("click", () => {
    window.museApp?.relaunchApp?.();
  });

  const promptEl = document.getElementById("imgGenPrompt");
  const enhanceBtn = document.getElementById("btnEnhanceImgPrompt");
  const sampleBtn = document.getElementById("btnSampleImgPrompt");
  const batchEl = document.getElementById("imgGenBatch");
  const clearPromptBtn = document.getElementById("imgGenClear");
  const negativeEl = document.getElementById("imgGenNegative");
  const chooseRefBtn = document.getElementById("imgGenChooseRef");
  const refPreviewsEl = document.getElementById("imgGenRefPreviews");
  const styleEl = document.getElementById("imgGenStyle");
  const providerEl = document.getElementById("imgGenProvider");
  const aspectPillsEl = document.getElementById("imgGenAspectPills");
  const aspectBadgeEl = document.getElementById("imgGenAspectBadge");
  const countPerPromptEl = document.getElementById("imgGenCountPerPrompt");
  const backgroundEl = document.getElementById("imgGenBackground");
  const generateBtn = document.getElementById("btnGenerateImage");
  const stageEl = document.getElementById("imgGenStage");
  const resultsEl = document.getElementById("imgGenResults");
  const countEl = document.getElementById("imgGenCount");
  const statusEl = document.getElementById("imgGenStatusText");
  const openFolderBtn = document.getElementById("btnOpenImagesFolder");
  const clearListBtn = document.getElementById("btnClearGeneratedImages");
  const historyListEl = document.getElementById("imgGenHistoryList");
  const historyOpenBtn = document.getElementById("btnHistoryOpenFolder");

  if (!generateBtn || !resultsEl || !stageEl) return;

  const HISTORY_STORAGE_KEY = "mvf_imggen_history_v1";
  let historyItems = [];
  try {
    const saved = JSON.parse(localStorage.getItem(HISTORY_STORAGE_KEY) || "[]");
    if (Array.isArray(saved)) historyItems = saved.slice(0, 30);
  } catch (_) {}

  function persistHistory() {
    try {
      const compact = historyItems.slice(0, 20).map(h => ({
        id: h.id,
        prompt: h.prompt,
        aspect: h.aspect,
        provider: h.provider,
        createdAt: h.createdAt,
        imagePath: h.imagePath || "",
        dataUrl: h.imagePath ? "" : (h.dataUrl || "")
      }));
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(compact));
    } catch (_) {}
  }

  function renderHistory() {
    if (!historyListEl) return;
    if (!historyItems.length) {
      historyListEl.innerHTML = `<div class="hint" style="padding:16px;text-align:center;">Chưa có lịch sử tạo ảnh.</div>`;
      return;
    }
    historyListEl.innerHTML = historyItems.map((item, idx) => {
      const src = itemImgSrc(item);
      const timeText = item.createdAt ? new Date(item.createdAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" }) : "";
      return `<div class="imggen-history-item" data-history-idx="${idx}">
        <img src="${src}" alt="">
        <div class="imggen-history-info">
          <div class="imggen-history-title">${escHtml(item.prompt)}</div>
          <div class="imggen-history-meta">${escHtml(item.aspect || "9:16")} · ${escHtml(timeText)}</div>
        </div>
      </div>`;
    }).join("");
    historyListEl.querySelectorAll("[data-history-idx]").forEach(row => {
      row.addEventListener("click", async () => {
        const item = historyItems[Number(row.dataset.historyIdx)];
        if (!item) return;
        const cloned = { ...item, ok: true };
        const existingIdx = generatedItems.findIndex(g => g.id && g.id === cloned.id);
        if (existingIdx >= 0) {
          activeStageIdx = existingIdx;
        } else {
          generatedItems.unshift(cloned);
          activeStageIdx = 0;
        }
        if (promptEl && cloned.prompt) promptEl.value = cloned.prompt;
        await renderResults();
      });
    });
  }

  const SAMPLE_GROUPS = [
    {
      group: "CHÂN DUNG",
      items: [
        "Chân dung thiếu nữ mặc cổ phục Việt bên hiên gỗ cổ, ánh nắng chiều dịu nhẹ, bokeh mượt",
        "Chân dung chàng trai trẻ đọc sách trong quán trà chiều, ánh sáng cửa sổ bên hông, tông màu ấm",
        "Chân dung nghệ nhân gốm Bát Tràng đang chuốt đất sét, ánh sáng studio tương phản nhẹ, chi tiết sắc nét"
      ]
    },
    {
      group: "PHONG CẢNH",
      items: [
        "Đồi chè Mộc Châu buổi sáng sớm phủ sương mỏng, tia nắng vàng xuyên qua thung lũng",
        "Thác Bản Giốc hùng vĩ mùa nước xanh ngọc, cầu vồng nhẹ trên mặt nước, góc nhìn flycam",
        "Bờ biển Phú Quốc lúc hoàng hôn tím hồng, hàng dừa nghiêng bóng trên cát mịn"
      ]
    },
    {
      group: "SẢN PHẨM",
      items: [
        "Lọ serum dưỡng da thủy tinh xanh đặt trên phiến đá travertine, ánh nắng xiên và bóng lá nhiệt đới",
        "Tai nghe không dây màu kem đặt trên bàn gỗ tối giản, ánh sáng studio mềm, nền trung tính sang trọng",
        "Hộp trà sen thủ công bọc giấy mỹ thuật, đặt cạnh tách trà nóng bốc khói nhẹ, góc chụp cận cảnh"
      ]
    },
    {
      group: "KIẾN TRÚC",
      items: [
        "Ngôi nhà gỗ phong cách Japandi giữa vườn sỏi trắng và hồ cá koi, ánh sáng ban mai",
        "Thư viện hiện đại mái vòm kính cong, ánh nắng rọi qua giếng trời xuống cầu thang xoắn ốc",
        "Con hẻm nhỏ Sài Gòn sau cơn mưa đêm, biển hiệu neon phản chiếu trên mặt đường ướt"
      ]
    },
    {
      group: "FANTASY / SCI-FI",
      items: [
        "Khu rừng phát sáng với những cây nấm khổng lồ màu lam ngọc, đom đóm bay lượn trong đêm huyền bí",
        "Trạm không gian quỹ đạo quay quanh hành tinh xanh ngọc, tàu con thoi đang cập bến, ánh sáng chân thực",
        "Pháp sư trẻ cầm trượng pha lê đứng trên vách đá nhìn xuống thung lũng mây trôi"
      ]
    },
    {
      group: "ẨM THỰC",
      items: [
        "Tô bún chả Hà Nội đầy đặn với thịt nướng xém cạnh, chén nước mắm ớt tỏi và rau sống tươi xanh",
        "Ly trà sữa matcha kem cheese phân tầng rõ nét trên bàn đá trắng, giọt sương lạnh bám quanh thành ly",
        "Đĩa bánh cuốn nóng rắc hành phi giòn vàng và chả lụa, ánh sáng tự nhiên từ cửa sổ quán sáng"
      ]
    },
    {
      group: "LOGO & ICON",
      items: [
        "Logo tối giản hình chim lạc cách điệu kết hợp nét tròn hiện đại, hai tông màu xanh navy và vàng đồng",
        "Bộ 6 icon 3D mềm mại cho ứng dụng tài chính cá nhân, bo góc tròn, nền trắng sạch sẽ",
        "Linh vật chú cáo nhỏ đeo tai nghe chơi game, phong cách sticker vector viền trắng rõ nét"
      ]
    }
  ];
  let selectedAspect = "9:16";
  let refImages = [];
  let generatedItems = [];
  let activeStageIdx = -1;
  const previewUrlMap = new Map();

  function escHtml(v) {
    return String(v || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  async function ensurePreviews(paths) {
    const missing = [...new Set((paths || []).filter(Boolean))].filter(p => !previewUrlMap.has(p));
    if (!missing.length) return;
    const previews = (await window.museApp?.previewFiles?.(missing)) || [];
    previews.forEach(p => { if (p?.path && p?.dataUrl) previewUrlMap.set(p.path, p.dataUrl); });
  }

  async function renderRefPreviews() {
    if (!refPreviewsEl) return;
    if (!refImages.length) {
      refPreviewsEl.innerHTML = "";
      return;
    }
    await ensurePreviews(refImages);
    refPreviewsEl.innerHTML = refImages.map((filePath, idx) => {
      const src = previewUrlMap.get(filePath) || "";
      return `<div class="thumb"><img src="${src}" title="${escHtml(filePath)}"><button type="button" data-imgref-rm="${idx}">×</button></div>`;
    }).join("");
    refPreviewsEl.querySelectorAll("[data-imgref-rm]").forEach(btn => {
      btn.addEventListener("click", () => {
        refImages.splice(Number(btn.dataset.imgrefRm), 1);
        renderRefPreviews();
      });
    });
  }

  async function ensureSavedFile(item) {
    if (!item) return "";
    if (item.imagePath) return item.imagePath;
    if (!item.dataUrl) return "";
    const saved = await window.museApp?.saveGeneratedImage?.({ dataUrl: item.dataUrl, prompt: item.prompt });
    if (saved?.ok && saved.imagePath) {
      item.imagePath = saved.imagePath;
      return saved.imagePath;
    }
    return "";
  }

  async function pushToVideoStudio(item) {
    const imagePath = await ensureSavedFile(item);
    if (!imagePath) return;
    const prompt = document.getElementById("prompt")?.value?.trim() || item.prompt || "Quay giới thiệu sản phẩm rõ nét";
    const videoChannel = document.getElementById("videoChannel")?.value || "bubu";
    const channelLabel = document.getElementById("videoChannel")?.selectedOptions?.[0]?.text || "";
    await window.museApp?.addJobs?.([{
      prompt,
      productImage: imagePath,
      aspect: selectedAspect === "16:9" || selectedAspect === "1:1" ? selectedAspect : "9:16",
      duration: document.getElementById("duration")?.value || "20s",
      quality: document.getElementById("quality")?.value || "1K",
      channel: videoChannel,
      channelLabel
    }]);
    document.getElementById("tabMuse")?.click();
  }

  async function rerenderItem(item) {
    if (!item?.prompt || generateBtn.disabled) return;
    if (promptEl) promptEl.value = item.prompt;
    generateBtn.click();
  }

  function itemImgSrc(item) {
    return item?.dataUrl || (item?.imagePath ? previewUrlMap.get(item.imagePath) : "") || "";
  }

  function renderStage() {
    const item = generatedItems[activeStageIdx];
    if (!item) {
      stageEl.innerHTML = `<div class="imggen-empty"><div style="font-size:38px;">🖼️</div><div><b>CHƯA CÓ HÌNH ẢNH NÀO</b></div><p class="hint">Nhập mô tả ảnh, chọn phong cách bên trái rồi nhấn <b>Tạo hình ảnh</b> để bắt đầu.</p></div>`;
      return;
    }
    if (!item.ok) {
      stageEl.innerHTML = `<div class="imggen-empty"><div style="font-size:32px;">❌</div><div class="error">${escHtml(item.error || "Không tạo được ảnh")}</div><p class="hint">${escHtml(item.prompt)}</p><button type="button" id="btnStageRetry" style="margin-top:8px;">🔄 Thử tạo lại</button></div>`;
      document.getElementById("btnStageRetry")?.addEventListener("click", () => rerenderItem(item));
      return;
    }
    const src = itemImgSrc(item);
    stageEl.innerHTML = `
      <img class="imggen-stage-img" src="${src}" alt="${escHtml(item.prompt)}">
      <div class="imggen-stage-actions">
        <button type="button" id="btnStageRerender">🔄 Render lại</button>
        <button type="button" id="btnStageVariant">✨ Biến thể</button>
        <button type="button" id="btnStageToVideo" class="btn-gold">🎬 Tạo video</button>
        <button type="button" id="btnStageDownload">⬇️ ${item.imagePath ? "Đã lưu · Mở" : "Tải về máy"}</button>
      </div>
    `;
    document.getElementById("btnStageRerender")?.addEventListener("click", () => rerenderItem(item));
    document.getElementById("btnStageDownload")?.addEventListener("click", async () => {
      const savedPath = await ensureSavedFile(item);
      if (savedPath) {
        renderStage();
        if (statusEl) statusEl.textContent = `Đã lưu ảnh: ${savedPath}`;
        window.museApp?.showResult?.(savedPath);
      }
    });
    document.getElementById("btnStageToVideo")?.addEventListener("click", () => pushToVideoStudio(item));
    document.getElementById("btnStageVariant")?.addEventListener("click", async () => {
      const savedPath = await ensureSavedFile(item);
      if (promptEl && !promptEl.value.trim()) promptEl.value = item.prompt || "";
      if (savedPath && !refImages.includes(savedPath)) {
        refImages = [savedPath, ...refImages].slice(0, 4);
        renderRefPreviews();
      }
      generateBtn.click();
    });
  }

  async function renderResults() {
    if (countEl) countEl.textContent = String(generatedItems.filter(x => x.ok).length);
    await ensurePreviews(generatedItems.filter(x => x.ok && x.imagePath && !x.dataUrl).map(x => x.imagePath));
    if (activeStageIdx < 0 && generatedItems.length) activeStageIdx = 0;
    if (activeStageIdx >= generatedItems.length) activeStageIdx = generatedItems.length - 1;
    renderStage();
    const slotCount = Math.max(4, Math.ceil(generatedItems.length / 4) * 4);
    const cards = [];
    for (let idx = 0; idx < slotCount; idx++) {
      const item = generatedItems[idx];
      if (!item) {
        cards.push(`<div class="imggen-thumb-card empty">🖼️</div>`);
        continue;
      }
      const isAct = idx === activeStageIdx ? "active" : "";
      if (!item.ok) {
        cards.push(`<div class="imggen-thumb-card ${isAct}" data-imggen-pick="${idx}">
          <div style="height:96px;display:grid;place-items:center;color:#c52c3d;font-size:12px;">❌ Lỗi</div>
          <div class="imggen-thumb-actions">
            <span class="imggen-thumb-meta">${escHtml(item.prompt)}</span>
            <button type="button" title="Render lại" data-imggen-retry="${idx}">🔄</button>
            <button type="button" title="Xóa" data-imggen-del="${idx}">🗑</button>
          </div>
        </div>`);
        continue;
      }
      const src = itemImgSrc(item);
      cards.push(`<div class="imggen-thumb-card ${isAct}" data-imggen-pick="${idx}">
        <img src="${src}" alt="${escHtml(item.prompt)}">
        <div class="imggen-thumb-actions">
          <span class="imggen-thumb-meta">${escHtml(item.aspect || selectedAspect)}</span>
          <button type="button" title="Render lại" data-imggen-retry="${idx}">🔄</button>
          <button type="button" title="Tải về máy" data-imggen-save="${idx}">⬇</button>
          <button type="button" title="Xóa" data-imggen-del="${idx}">🗑</button>
        </div>
      </div>`);
    }
    resultsEl.innerHTML = cards.join("");

    resultsEl.querySelectorAll("[data-imggen-pick]").forEach(card => {
      card.addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        activeStageIdx = Number(card.dataset.imggenPick);
        renderResults();
      });
    });
    resultsEl.querySelectorAll("[data-imggen-retry]").forEach(btn => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        rerenderItem(generatedItems[Number(btn.dataset.imggenRetry)]);
      });
    });
    resultsEl.querySelectorAll("[data-imggen-save]").forEach(btn => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const item = generatedItems[Number(btn.dataset.imggenSave)];
        const savedPath = await ensureSavedFile(item);
        if (savedPath && statusEl) statusEl.textContent = `Đã lưu ảnh: ${savedPath}`;
        renderStage();
      });
    });
    resultsEl.querySelectorAll("[data-imggen-del]").forEach(btn => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        generatedItems.splice(Number(btn.dataset.imggenDel), 1);
        renderResults();
      });
    });
  }

  aspectPillsEl?.querySelectorAll("button[data-aspect]").forEach(btn => {
    btn.addEventListener("click", () => {
      selectedAspect = btn.dataset.aspect || "9:16";
      aspectPillsEl.querySelectorAll("button").forEach(b => b.classList.toggle("active", b === btn));
      if (aspectBadgeEl) aspectBadgeEl.textContent = `Khung ${selectedAspect}`;
    });
  });

  const modalSamples = document.getElementById("modalPromptSamples");
  const samplesBody = document.getElementById("promptSamplesBody");
  const closeSamplesBtn = document.getElementById("btnClosePromptSamples");

  function openPromptSamplesModal() {
    if (!modalSamples || !samplesBody) return;
    samplesBody.innerHTML = SAMPLE_GROUPS.map(grp => {
      const btns = grp.items.map(text => `<button type="button" class="sample-item-btn" data-sample-text="${escHtml(text)}">${escHtml(text)}</button>`).join("");
      return `<div class="sample-group-title">${escHtml(grp.group)}</div>${btns}`;
    }).join("");
    samplesBody.querySelectorAll("[data-sample-text]").forEach(btn => {
      btn.addEventListener("click", () => {
        if (promptEl) promptEl.value = btn.dataset.sampleText || "";
        modalSamples.style.display = "none";
      });
    });
    modalSamples.style.display = "flex";
  }

  sampleBtn?.addEventListener("click", openPromptSamplesModal);
  closeSamplesBtn?.addEventListener("click", () => { if (modalSamples) modalSamples.style.display = "none"; });
  modalSamples?.addEventListener("click", (e) => { if (e.target === modalSamples) modalSamples.style.display = "none"; });

  enhanceBtn?.addEventListener("click", async () => {
    const base = String(promptEl?.value || "").trim();
    if (!base) {
      if (statusEl) statusEl.textContent = "Hãy nhập ý tưởng ngắn trước khi bấm AI nâng cấp prompt.";
      return;
    }
    const oldText = enhanceBtn.textContent;
    enhanceBtn.disabled = true;
    enhanceBtn.textContent = "⏳ Đang nâng cấp...";
    try {
      const res = await window.museApp?.enhanceImagePrompt?.({ prompt: base, style: styleEl?.value || "" });
      if (res?.ok && res.prompt && promptEl) {
        promptEl.value = res.prompt;
        if (statusEl) statusEl.textContent = `Đã nâng cấp prompt (${res.provider || "AI"}).`;
      } else if (statusEl) {
        statusEl.textContent = res?.error || "Không nâng cấp được prompt.";
      }
    } finally {
      enhanceBtn.disabled = false;
      enhanceBtn.textContent = oldText;
    }
  });

  clearPromptBtn?.addEventListener("click", () => {
    if (promptEl) promptEl.value = "";
  });

  chooseRefBtn?.addEventListener("click", async () => {
    const picked = await window.museApp?.chooseImageRefs?.();
    if (Array.isArray(picked) && picked.length) {
      refImages = Array.from(new Set([...refImages, ...picked])).slice(0, 4);
      renderRefPreviews();
    }
  });

  openFolderBtn?.addEventListener("click", () => window.museApp?.openImagesFolder?.());
  historyOpenBtn?.addEventListener("click", () => window.museApp?.openImagesFolder?.());
  clearListBtn?.addEventListener("click", () => {
    generatedItems = [];
    activeStageIdx = -1;
    renderResults();
  });

  renderResults();
  renderHistory();

  generateBtn.addEventListener("click", async () => {
    const prompt = String(promptEl?.value || "").trim();
    if (!prompt) {
      if (statusEl) statusEl.textContent = "Hãy nhập mô tả hình ảnh cần tạo.";
      return;
    }
    const oldText = generateBtn.textContent;
    generateBtn.disabled = true;
    generateBtn.textContent = "⏳ Đang tạo hình ảnh...";
    if (statusEl) statusEl.textContent = "Đang xử lý tạo ảnh...";
    try {
      const res = await window.museApp?.generateImages?.({
        prompt,
        batch: Boolean(batchEl?.checked),
        negative: String(negativeEl?.value || "").trim(),
        style: styleEl?.value || "",
        provider: providerEl?.value || "auto",
        count: Number(countPerPromptEl?.value || 1),
        background: backgroundEl?.value || "default",
        aspect: selectedAspect,
        refImages
      });
      const list = Array.isArray(res?.results) ? res.results : [];
      const stamped = list.map(item => ({
        ...item,
        id: item.id || `imgh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString()
      }));
      generatedItems = [...stamped, ...generatedItems];
      const okItems = stamped.filter(x => x.ok);
      if (okItems.length) {
        historyItems = [...okItems, ...historyItems].slice(0, 30);
        persistHistory();
        renderHistory();
      }
      activeStageIdx = 0;
      await renderResults();
      if (statusEl) {
        const okCount = list.filter(x => x.ok).length;
        statusEl.textContent = okCount
          ? `Đã tạo xong ${okCount}/${list.length} hình ảnh.`
          : (res?.error || "Chưa tạo được hình ảnh.");
      }
    } finally {
      generateBtn.disabled = false;
      generateBtn.textContent = oldText;
    }
  });
})();
