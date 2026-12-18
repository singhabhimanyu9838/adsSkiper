(() => {
  // src/shared/constants.js
  var SETTINGS_KEY = "autoskipSettings";
  var STATS_KEY = "autoskipStats";
  var STATUS_MESSAGE = "AUTOSKIP_GET_STATUS";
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

  // src/popup/popup.js
  var toggle = document.querySelector("#enabled-toggle");
  var statusText = document.querySelector("#status-text");
  var statusMark = document.querySelector("#status-mark");
  var errorText = document.querySelector("#error-text");
  document.querySelector("#settings-link").addEventListener("click", (event) => {
    event.preventDefault();
    chrome.runtime.openOptionsPage().catch(() => showError("Could not open Settings."));
  });
  function showError(message) {
    errorText.textContent = message;
    errorText.hidden = false;
  }
  async function updateStatus(enabled) {
    if (!enabled) {
      statusText.textContent = "Automatic skip is off";
      statusMark.dataset.state = "off";
      return;
    }
    try {
      const [tab] = await chrome.tabs.query({
        active: true,
        lastFocusedWindow: true
      });
      const status = await chrome.tabs.sendMessage(tab.id, {
        type: STATUS_MESSAGE
      });
      statusText.textContent = status.playerDetected ? "Ready on this YouTube player" : "Waiting for a YouTube player";
      statusMark.dataset.state = "ready";
    } catch {
      statusText.textContent = "Open a YouTube video to use AutoSkip";
      statusMark.dataset.state = "off";
    }
  }
  async function render() {
    const settings = normalizeSettings(await readSettings());
    toggle.setAttribute("aria-checked", String(settings.autoskipEnabled));
    toggle.title = settings.autoskipEnabled ? "Disable automatic skip" : "Enable automatic skip";
    const stats = await readStats();
    document.querySelector("#attempt-count").textContent = settings.aggregateActionStatistics ? String(stats.attempts) : "-";
    document.querySelector("#confirmed-count").textContent = settings.aggregateActionStatistics ? String(stats.confirmed) : "-";
    document.querySelector(".stat-note").textContent = settings.aggregateActionStatistics ? "Confirmed means the player left its ad state after an attempt." : "Local action statistics are disabled in Settings.";
    await updateStatus(settings.autoskipEnabled);
  }
  toggle.addEventListener("click", async () => {
    toggle.disabled = true;
    try {
      const current = await readSettings();
      const settings = await writeSettings({
        autoskipEnabled: !current.autoskipEnabled
      });
      await render();
      toggle.setAttribute("aria-checked", String(settings.autoskipEnabled));
    } catch {
      showError("Could not save your preference.");
    } finally {
      toggle.disabled = false;
    }
  });
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === "local" && changes.autoskipStats) render();
  });
  render().catch(() => {
    toggle.setAttribute("aria-checked", String(DEFAULT_SETTINGS.autoskipEnabled));
    showError("AutoSkip could not load its local settings.");
  });
})();
