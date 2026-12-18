(() => {
  // src/shared/constants.js
  var SETTINGS_KEY = "autoskipSettings";
  var STATS_KEY = "autoskipStats";
  var DEFAULT_SETTINGS = Object.freeze({
    autoskipEnabled: true,
    diagnosticsEnabled: false,
    aggregateActionStatistics: true
  });
  var DEFAULT_STATS = Object.freeze({
    attempts: 0,
    confirmed: 0
  });

  // src/shared/settings.js
  function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }
  function normalizeSettings(value) {
    if (!isRecord(value)) return { ...DEFAULT_SETTINGS };
    return {
      autoskipEnabled: typeof value.autoskipEnabled === "boolean" ? value.autoskipEnabled : DEFAULT_SETTINGS.autoskipEnabled,
      diagnosticsEnabled: typeof value.diagnosticsEnabled === "boolean" ? value.diagnosticsEnabled : DEFAULT_SETTINGS.diagnosticsEnabled,
      aggregateActionStatistics: typeof value.aggregateActionStatistics === "boolean" ? value.aggregateActionStatistics : DEFAULT_SETTINGS.aggregateActionStatistics
    };
  }
  function normalizeStats(value) {
    if (!isRecord(value)) return { ...DEFAULT_STATS };
    const safeCount = (count) => Number.isSafeInteger(count) && count >= 0 ? count : 0;
    return {
      attempts: safeCount(value.attempts),
      confirmed: safeCount(value.confirmed)
    };
  }
  async function readSettings(storage = chrome.storage.local) {
    try {
      const stored = await storage.get(SETTINGS_KEY);
      return normalizeSettings(stored?.[SETTINGS_KEY]);
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }
  async function writeSettings(patch, storage = chrome.storage.local) {
    const current = await readSettings(storage);
    const next = normalizeSettings({ ...current, ...patch });
    await storage.set({ [SETTINGS_KEY]: next });
    return next;
  }
  async function readStats(storage = chrome.storage.local) {
    try {
      const stored = await storage.get(STATS_KEY);
      return normalizeStats(stored?.[STATS_KEY]);
    } catch {
      return { ...DEFAULT_STATS };
    }
  }

  // src/options/options.js
  var settingNames = [
    "autoskipEnabled",
    "aggregateActionStatistics",
    "diagnosticsEnabled"
  ];
  var saveStatus = document.querySelector("#save-status");
  async function render() {
    const settings = await readSettings();
    for (const name of settingNames) {
      document.querySelector(`#${name}`).checked = settings[name];
    }
    const stats = await readStats();
    document.querySelector("#statistics-summary").textContent = `${stats.attempts} attempts, ${stats.confirmed} confirmed`;
  }
  for (const name of settingNames) {
    document.querySelector(`#${name}`).addEventListener("change", async (event) => {
      try {
        await writeSettings({ [name]: event.currentTarget.checked });
        saveStatus.textContent = "Saved";
      } catch {
        saveStatus.textContent = "Could not save this setting";
        render();
      }
    });
  }
  document.querySelector("#reset-stats").addEventListener("click", async () => {
    try {
      await chrome.storage.local.set({ autoskipStats: { ...DEFAULT_STATS } });
      saveStatus.textContent = "Totals reset";
      await render();
    } catch {
      saveStatus.textContent = "Could not reset totals";
    }
  });
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local" && changes.autoskipStats) render();
  });
  render().catch(() => {
    saveStatus.textContent = "Could not load local settings";
  });
})();
