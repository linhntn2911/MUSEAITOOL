"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("museApp", {
  openMuse: () => ipcRenderer.invoke("muse:open"),
  listMuseAccounts: () => ipcRenderer.invoke("muse:accounts:list"),
  addMuseAccount: (label) => ipcRenderer.invoke("muse:accounts:add", { label }),
  removeMuseAccount: (accountId) => ipcRenderer.invoke("muse:accounts:remove", { accountId }),
  switchMuseAccount: (accountId) => ipcRenderer.invoke("muse:accounts:switch", { accountId }),
  status: () => ipcRenderer.invoke("muse:status"),
  showChrome: () => ipcRenderer.invoke("muse:show"),
  hideChrome: () => ipcRenderer.invoke("muse:hide"),
  getState: () => ipcRenderer.invoke("state:get"),
  saveConfig: (config) => ipcRenderer.invoke("config:save", config),
  chooseProductImages: () => ipcRenderer.invoke("files:products"),
  importProductLinks: (links) => ipcRenderer.invoke("files:product-links", { links }),
  saveProductLinksArchive: (links) => ipcRenderer.invoke("files:product-links-archive-save", { links }),
  openProductLinksArchive: (links) => ipcRenderer.invoke("files:product-links-archive-open", { links }),
  chooseProductLinksExcel: () => ipcRenderer.invoke("files:product-links-excel"),
  saveProductLinksTemplate: () => ipcRenderer.invoke("files:product-links-template"),
  chooseCharacterImage: () => ipcRenderer.invoke("files:character"),
  previewFiles: (paths) => ipcRenderer.invoke("files:preview", paths),
  addJobs: (jobs) => ipcRenderer.invoke("queue:add", jobs),
  removeJobs: (ids) => ipcRenderer.invoke("queue:remove", ids),
  deleteCompletedVideos: (ids) => ipcRenderer.invoke("queue:delete-completed-videos", ids),
  retryJobs: (ids) => ipcRenderer.invoke("queue:retry", ids),
  runQueue: () => ipcRenderer.invoke("queue:run"),
  pauseQueue: () => ipcRenderer.invoke("queue:pause"),
  resumeQueue: () => ipcRenderer.invoke("queue:resume"),
  stopQueue: () => ipcRenderer.invoke("queue:stop"),
  runOne: (id) => ipcRenderer.invoke("queue:run-one", id),
  scanMedia: () => ipcRenderer.invoke("media:scan"),
  openDownloads: () => ipcRenderer.invoke("media:open"),
  showResult: (filePath) => ipcRenderer.invoke("media:show", filePath),
  generateImages: (options) => ipcRenderer.invoke("image:generate", options),
  saveGeneratedImage: (options) => ipcRenderer.invoke("image:save", options),
  enhanceImagePrompt: (options) => ipcRenderer.invoke("image:enhance-prompt", options),
  chooseImageRefs: () => ipcRenderer.invoke("image:choose-refs"),
  openImagesFolder: () => ipcRenderer.invoke("image:open-folder"),
  relaunchApp: () => ipcRenderer.invoke("app:relaunch"),
  onState: (fn) => ipcRenderer.on("state", (_event, state) => fn(state)),
  onLog: (fn) => ipcRenderer.on("log", (_event, line) => fn(line))
});

contextBridge.exposeInMainWorld("tiktokApp", {
  // Accounts
  listAccounts: () => ipcRenderer.invoke("tiktok:accounts:list"),
  addAccount: (label) => ipcRenderer.invoke("tiktok:accounts:add", { label }),
  checkAccount: (accountId) => ipcRenderer.invoke("tiktok:accounts:check", { accountId }),
  showAccount: (accountId) => ipcRenderer.invoke("tiktok:accounts:show", { accountId }),
  hideAccount: (accountId) => ipcRenderer.invoke("tiktok:accounts:hide", { accountId }),
  pauseAccount: (accountId) => ipcRenderer.invoke("tiktok:accounts:pause", { accountId }),
  resumeAccount: (accountId) => ipcRenderer.invoke("tiktok:accounts:resume", { accountId }),
  removeAccount: (accountId, removeProfile) => ipcRenderer.invoke("tiktok:accounts:remove", { accountId, removeProfile }),

  // Queue
  getState: () => ipcRenderer.invoke("tiktok:state:get"),
  addFiles: () => ipcRenderer.invoke("tiktok:jobs:add-files"),
  addMuseResults: (museJobIds) => ipcRenderer.invoke("tiktok:jobs:add-muse-results", { museJobIds }),
  updateJob: (jobId, patch, expectedUpdatedAt) => ipcRenderer.invoke("tiktok:jobs:update", { jobId, patch, expectedUpdatedAt }),
  removeJobs: (jobIds, deleteProcessed) => ipcRenderer.invoke("tiktok:jobs:remove", { jobIds, deleteProcessed }),
  runJobs: (jobIds) => ipcRenderer.invoke("tiktok:jobs:run", { jobIds }),
  pauseJobs: (jobIds) => ipcRenderer.invoke("tiktok:jobs:pause", { jobIds }),
  resumeJobs: (jobIds) => ipcRenderer.invoke("tiktok:jobs:resume", { jobIds }),
  stopJobs: (jobIds) => ipcRenderer.invoke("tiktok:jobs:stop", { jobIds }),
  retryJobs: (jobIds) => ipcRenderer.invoke("tiktok:jobs:retry", { jobIds }),
  reconcileJob: (jobId, decision) => ipcRenderer.invoke("tiktok:jobs:reconcile", { jobId, decision }),
  recalculateSchedule: (jobIds) => ipcRenderer.invoke("tiktok:jobs:recalculate-schedule", { jobIds }),

  // Content & Products
  testApiKey: (apiKey) => ipcRenderer.invoke("tiktok:content:test-key", { apiKey }),
  saveApiKey: (apiKey) => ipcRenderer.invoke("tiktok:content:save-key", { apiKey }),
  getApiKeyStatus: () => ipcRenderer.invoke("tiktok:content:key-status"),
  generateContent: (jobIds, options) => ipcRenderer.invoke("tiktok:content:generate", { jobIds, options }),
  restoreContent: (jobIds) => ipcRenderer.invoke("tiktok:content:restore", { jobIds }),
  updateSettings: (patch) => ipcRenderer.invoke("tiktok:settings:update", { patch }),
  syncShowcase: (accountId) => ipcRenderer.invoke("tiktok:products:sync-showcase", { accountId }),
  verifyProduct: (jobIds) => ipcRenderer.invoke("tiktok:products:verify", { jobIds: Array.isArray(jobIds) ? jobIds : [jobIds] }),
  cancelVerifyProduct: () => ipcRenderer.invoke("tiktok:products:verify-cancel"),
  pickProductImage: (jobId) => ipcRenderer.invoke("tiktok:jobs:pick-product-image", { jobId }),
  confirmProduct: (jobId, productId) => ipcRenderer.invoke("tiktok:products:confirm", { jobId, productId }),

  // Audio & Media
  chooseAudioSource: () => ipcRenderer.invoke("tiktok:audio:choose-source"),
  previewAudio: (jobId, config) => ipcRenderer.invoke("tiktok:audio:preview", { jobId, config }),
  processAudio: (jobIds) => ipcRenderer.invoke("tiktok:audio:process", { jobIds }),
  pinAudio: (mediaAssetId, pinned) => ipcRenderer.invoke("tiktok:audio:pin", { mediaAssetId, pinned }),
  cleanupMedia: (dryRun) => ipcRenderer.invoke("tiktok:media:cleanup", { dryRun }),

  // Events
  onTikTokState: (fn) => ipcRenderer.on("tiktok:state", (_event, state) => fn(state)),
  onTikTokLog: (fn) => ipcRenderer.on("tiktok:log", (_event, log) => fn(log)),
  onAttention: (fn) => ipcRenderer.on("tiktok:attention", (_event, data) => fn(data))
});

contextBridge.exposeInMainWorld("adScriptApp", {
  generate: (options) => ipcRenderer.invoke("adscript:generate", options),
  saveApiKey: (apiKey) => ipcRenderer.invoke("tiktok:content:save-key", { apiKey }),
  testApiKey: (apiKey) => ipcRenderer.invoke("tiktok:content:test-key", { apiKey }),
  getApiKeyStatus: () => ipcRenderer.invoke("tiktok:content:key-status")
});
