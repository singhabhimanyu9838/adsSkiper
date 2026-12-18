(() => {
  // src/shared/constants.js
  var SETTINGS_KEY = "autoskipSettings";
  var STATS_KEY = "autoskipStats";
  var STATUS_MESSAGE = "AUTOSKIP_GET_STATUS";
  var TRUSTED_SKIP_CLICK_MESSAGE = "AUTOSKIP_TRUSTED_SKIP_CLICK";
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
  async function readStats(storage = chrome.storage.local) {
    try {
      const stored = await storage.get(STATS_KEY);
      return normalizeStats(stored?.[STATS_KEY]);
    } catch {
      return { ...DEFAULT_STATS };
    }
  }
  async function recordAttempt({
    confirmed = false,
    storage = chrome.storage.local
  } = {}) {
    const current = await readStats(storage);
    const next = {
      attempts: current.attempts + 1,
      confirmed: current.confirmed + (confirmed ? 1 : 0)
    };
    await storage.set({ [STATS_KEY]: next });
    return next;
  }
  async function recordConfirmation(storage = chrome.storage.local) {
    const current = await readStats(storage);
    const next = { ...current, confirmed: current.confirmed + 1 };
    await storage.set({ [STATS_KEY]: next });
    return next;
  }

  // src/content/detector.js
  var SKIP_CONTROL_SELECTORS = Object.freeze([
    "#movie_player button.ytp-ad-skip-button",
    "#movie_player button.ytp-ad-skip-button-modern",
    "#movie_player button.ytp-skip-ad-button",
    '#movie_player [role="button"].ytp-ad-skip-button',
    '#movie_player [role="button"].ytp-ad-skip-button-modern',
    '#movie_player [role="button"].ytp-skip-ad-button',
    "#movie_player .ytp-ad-skip-button-slot button",
    '#movie_player .ytp-ad-skip-button-slot [role="button"]',
    "#movie_player .ytp-ad-skip-button-container button",
    '#movie_player .ytp-ad-skip-button-container [role="button"]',
    "#movie_player .ytp-ad-skip-button-modern",
    "#movie_player .ytp-ad-skip-button",
    "#movie_player .ytp-skip-ad-button"
  ]);
  function findPlayer(document2 = globalThis.document) {
    return document2.querySelector("#movie_player");
  }
  function isSkipLabel(element) {
    const label = (element.getAttribute("aria-label") || element.title || element.innerText || element.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
    return label === "skip" || label === "skip ad" || label === "skip ads";
  }
  function isInSkipCorner(element, player) {
    const playerRect = player.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.left >= playerRect.left + playerRect.width * 0.6 && rect.top >= playerRect.top + playerRect.height * 0.5 && rect.right <= playerRect.right && rect.bottom <= playerRect.bottom;
  }
  function isAdSkipFallback(element, player) {
    if (!player?.classList.contains("ad-showing")) return false;
    if (!element?.matches('button, [role="button"]')) return false;
    const candidates = [
      ...player.querySelectorAll('button, [role="button"]')
    ].filter((candidate) => {
      if (candidate.disabled || candidate.getAttribute("aria-disabled") === "true" || candidate.closest('[disabled], [aria-disabled="true"]')) {
        return false;
      }
      return isSkipLabel(candidate) && isInSkipCorner(candidate, player);
    });
    return candidates.length === 1 && candidates[0] === element;
  }
  function findSkipControl(player) {
    if (!player?.isConnected) return null;
    for (const selector of SKIP_CONTROL_SELECTORS) {
      const candidate = player.querySelector(
        selector.replace("#movie_player ", "")
      );
      if (!candidate) continue;
      if (candidate.matches('button, [role="button"]')) return candidate;
      return candidate.querySelector('button:not([disabled]), [role="button"]') ?? candidate;
    }
    const fallbackCandidates = [
      ...player.querySelectorAll('button, [role="button"]')
    ].filter((candidate) => isAdSkipFallback(candidate, player));
    return fallbackCandidates.length === 1 ? fallbackCandidates[0] : null;
  }

  // src/content/validator.js
  function isVisible(element) {
    if (element.hidden || element.getAttribute("aria-hidden") === "true")
      return false;
    if (element.getClientRects().length === 0) return false;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = element.ownerDocument.defaultView.getComputedStyle(element);
    return style.display !== "none" && style.visibility !== "hidden" && style.visibility !== "collapse" && style.opacity !== "0";
  }
  function matchesKnownControl(element, player) {
    return SKIP_CONTROL_SELECTORS.some((selector) => {
      const localSelector = selector.replace("#movie_player ", "");
      const knownControl = player.querySelector(localSelector);
      if (!knownControl) return false;
      if (knownControl === element && element.matches(localSelector)) return true;
      return element.matches('button, [role="button"]') && knownControl.contains(element) && element.closest(localSelector) === knownControl;
    });
  }
  function validateSkipControl(element, player, document2 = globalThis.document) {
    if (!element || !player || !document2) return false;
    if (!element.isConnected || !player.isConnected) return false;
    if (player.ownerDocument !== document2 || element.ownerDocument !== document2)
      return false;
    if (element.closest("#movie_player") !== player) return false;
    if (!matchesKnownControl(element, player) && !isAdSkipFallback(element, player)) {
      return false;
    }
    if (element.disabled || element.getAttribute("aria-disabled") === "true")
      return false;
    if (element.closest('[disabled], [aria-disabled="true"]')) return false;
    return isVisible(element);
  }

  // src/content/action-controller.js
  var ActionController = class {
    constructor({
      storage,
      isEnabled,
      recordStatistics = () => true,
      diagnosticsEnabled = () => false,
      dispatchClick = async (candidate) => {
        candidate.click();
        return { attempted: true, method: "synthetic" };
      },
      onStatus = () => {
      },
      confirmationDelay = 1200,
      retryDelay = 120,
      maxAttempts = 2
    }) {
      this.storage = storage;
      this.isEnabled = isEnabled;
      this.recordStatistics = recordStatistics;
      this.diagnosticsEnabled = diagnosticsEnabled;
      this.dispatchClick = dispatchClick;
      this.onStatus = onStatus;
      this.confirmationDelay = confirmationDelay;
      this.retryDelay = retryDelay;
      this.maxAttempts = maxAttempts;
      this.inFlight = /* @__PURE__ */ new WeakSet();
      this.attemptCounts = /* @__PURE__ */ new WeakMap();
      this.retryScheduled = /* @__PURE__ */ new WeakSet();
      this.confirmed = /* @__PURE__ */ new WeakSet();
      this.pendingTimers = /* @__PURE__ */ new Set();
      this.destroyed = false;
    }
    async activate(candidate, player, document2 = globalThis.document, { detectedAt = performance.now(), reason = "direct" } = {}) {
      if (this.destroyed || !this.isEnabled()) return false;
      const attempts = this.attemptCounts.get(candidate) ?? 0;
      if (attempts >= this.maxAttempts || this.retryScheduled.has(candidate) || this.inFlight.has(candidate))
        return false;
      if (!validateSkipControl(candidate, player, document2)) return false;
      this.inFlight.add(candidate);
      this.attemptCounts.set(candidate, attempts + 1);
      const wasAdShowing = player.classList.contains("ad-showing");
      try {
        const clickStartedAt = performance.now();
        const clickResult = await this.dispatchClick(candidate, player, document2);
        const clickCompletedAt = performance.now();
        if (!clickResult?.attempted) {
          this.attemptCounts.delete(candidate);
          return false;
        }
        if (this.recordStatistics())
          await recordAttempt({ storage: this.storage });
        if (this.diagnosticsEnabled())
          console.info(
            `[AutoSkip ${(/* @__PURE__ */ new Date()).toISOString()}] source=${reason} detectionLatencyMs=${Math.max(0, Math.round(clickStartedAt - detectedAt))} clickDispatchMs=${Math.max(0, Math.round(clickCompletedAt - clickStartedAt))} method=${clickResult.method}`
          );
        this.onStatus({ type: "attempted", method: clickResult.method });
        this.confirm(candidate, player, wasAdShowing);
        this.scheduleRetry(candidate, player, document2);
        return true;
      } catch (error) {
        console.warn("AutoSkip could not activate the skip control.", error);
        return false;
      } finally {
        this.inFlight.delete(candidate);
      }
    }
    scheduleRetry(candidate, player, document2) {
      if ((this.attemptCounts.get(candidate) ?? 0) >= this.maxAttempts) return;
      this.retryScheduled.add(candidate);
      const timer = setTimeout(() => {
        this.pendingTimers.delete(timer);
        this.retryScheduled.delete(candidate);
        if (this.destroyed || !this.isEnabled()) return;
        this.activate(candidate, player, document2);
      }, this.retryDelay);
      this.pendingTimers.add(timer);
    }
    confirm(candidate, player, wasAdShowing) {
      const timer = setTimeout(async () => {
        this.pendingTimers.delete(timer);
        if (this.destroyed) return;
        const confirmed = wasAdShowing && !this.confirmed.has(candidate) && player.isConnected && player.classList.contains("ad-showing") === false && candidate.isConnected === false;
        if (!confirmed) return;
        this.confirmed.add(candidate);
        try {
          if (this.recordStatistics()) await recordConfirmation(this.storage);
          if (this.diagnosticsEnabled())
            console.info(
              `[AutoSkip ${(/* @__PURE__ */ new Date()).toISOString()}] ad-end confirmed after skip click.`
            );
          this.onStatus({ type: "confirmed" });
        } catch (error) {
          console.warn("AutoSkip could not update local statistics.", error);
        }
      }, this.confirmationDelay);
      this.pendingTimers.add(timer);
    }
    destroy() {
      this.destroyed = true;
      for (const timer of this.pendingTimers) clearTimeout(timer);
      this.pendingTimers.clear();
    }
  };

  // src/content/observer.js
  var PlayerObserver = class {
    constructor({
      document: document2 = globalThis.document,
      onCandidate,
      onPlayerChange = () => {
      },
      shouldRun = () => true,
      fallbackInterval = 250
    }) {
      this.document = document2;
      this.onCandidate = onCandidate;
      this.onPlayerChange = onPlayerChange;
      this.shouldRun = shouldRun;
      this.fallbackInterval = fallbackInterval;
      this.player = null;
      this.playerObserver = null;
      this.documentObserver = null;
      this.fallbackTimer = null;
      this.scheduled = false;
      this.destroyed = false;
      this.pendingReason = "mutation";
      this.handleNavigation = () => {
        this.attachPlayer();
        this.schedule("navigation");
      };
    }
    start() {
      if (this.destroyed || this.documentObserver) return;
      this.documentObserver = new MutationObserver((records) => {
        const playerWasReplaced = this.player !== null && !this.player.isConnected || records.some(
          (record) => [...record.addedNodes, ...record.removedNodes].some((node) => {
            if (node.nodeType !== Node.ELEMENT_NODE) return false;
            return node.id === "movie_player" || node.querySelector?.("#movie_player");
          })
        );
        if (!playerWasReplaced) return;
        this.attachPlayer();
        this.schedule("player-replacement");
      });
      this.documentObserver.observe(this.document.documentElement, {
        childList: true,
        subtree: true
      });
      this.document.addEventListener("yt-navigate-finish", this.handleNavigation);
      this.document.addEventListener(
        "yt-page-data-updated",
        this.handleNavigation
      );
      this.attachPlayer();
      this.schedule("initial");
    }
    attachPlayer() {
      const nextPlayer = findPlayer(this.document);
      if (nextPlayer === this.player) return;
      this.playerObserver?.disconnect();
      this.playerObserver = null;
      this.player = nextPlayer;
      this.onPlayerChange(nextPlayer);
      if (nextPlayer) {
        this.playerObserver = new MutationObserver(
          () => this.schedule("player-mutation")
        );
        this.playerObserver.observe(nextPlayer, {
          attributes: true,
          childList: true,
          subtree: true,
          attributeFilter: [
            "class",
            "style",
            "hidden",
            "aria-hidden",
            "disabled",
            "aria-disabled"
          ]
        });
      } else {
        this.stopFallbackCheck();
      }
    }
    schedule(reason = "mutation") {
      this.pendingReason = reason;
      if (this.scheduled || this.destroyed) return;
      this.scheduled = true;
      queueMicrotask(() => {
        this.scheduled = false;
        if (this.destroyed) return;
        if (!this.player?.isConnected) this.attachPlayer();
        this.checkPlayer(this.pendingReason);
      });
    }
    checkPlayer(reason) {
      const player = this.player;
      if (!player?.isConnected) {
        this.stopFallbackCheck();
        return;
      }
      if (this.shouldRun() && player.classList.contains("ad-showing")) {
        this.startFallbackCheck();
      } else {
        this.stopFallbackCheck();
      }
      const candidate = findSkipControl(player);
      if (candidate) {
        this.onCandidate(candidate, player, {
          detectedAt: performance.now(),
          reason
        });
      }
    }
    startFallbackCheck() {
      if (this.fallbackTimer !== null) return;
      this.fallbackTimer = setInterval(() => {
        if (this.destroyed || !this.shouldRun()) {
          this.stopFallbackCheck();
          return;
        }
        if (!this.player?.isConnected) this.attachPlayer();
        if (!this.player?.classList.contains("ad-showing")) {
          this.stopFallbackCheck();
          return;
        }
        this.checkPlayer("fallback");
      }, this.fallbackInterval);
    }
    stopFallbackCheck() {
      if (this.fallbackTimer === null) return;
      clearInterval(this.fallbackTimer);
      this.fallbackTimer = null;
    }
    destroy() {
      this.destroyed = true;
      this.documentObserver?.disconnect();
      this.playerObserver?.disconnect();
      this.stopFallbackCheck();
      this.document.removeEventListener(
        "yt-navigate-finish",
        this.handleNavigation
      );
      this.document.removeEventListener(
        "yt-page-data-updated",
        this.handleNavigation
      );
      this.documentObserver = null;
      this.playerObserver = null;
      this.player = null;
    }
  };

  // src/content/index.js
  var INSTANCE_KEY = "__autoskipContentInstance__";
  async function initialize() {
    if (globalThis[INSTANCE_KEY]) return;
    let settings = await readSettings();
    let playerDetected = false;
    const actionController = new ActionController({
      isEnabled: () => settings.autoskipEnabled,
      recordStatistics: () => settings.aggregateActionStatistics,
      diagnosticsEnabled: () => settings.diagnosticsEnabled,
      dispatchClick: async (candidate, player, document2) => {
        const rect = candidate.getBoundingClientRect();
        try {
          const response = await chrome.runtime.sendMessage({
            type: TRUSTED_SKIP_CLICK_MESSAGE,
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2
          });
          if (response?.clicked) {
            return { attempted: true, method: "browser-input" };
          }
        } catch (error) {
          if (settings.diagnosticsEnabled) {
            console.warn("AutoSkip could not use browser-input clicking.", error);
          }
        }
        if (!validateSkipControl(candidate, player, document2)) {
          return { attempted: false };
        }
        candidate.click();
        return { attempted: true, method: "DOM click" };
      }
    });
    const observer = new PlayerObserver({
      onCandidate: (candidate, player, metadata) => actionController.activate(candidate, player, document, metadata),
      shouldRun: () => settings.autoskipEnabled,
      onPlayerChange: (player) => {
        playerDetected = Boolean(player);
      }
    });
    const instance = {
      status() {
        return { enabled: settings.autoskipEnabled, playerDetected };
      },
      destroy() {
        observer.destroy();
        actionController.destroy();
        chrome.storage.onChanged.removeListener(handleStorageChange);
        chrome.runtime.onMessage.removeListener(handleMessage);
        delete globalThis[INSTANCE_KEY];
      }
    };
    const handleStorageChange = (changes, areaName) => {
      if (areaName === "local" && changes[SETTINGS_KEY]) {
        settings = normalizeSettings(
          changes[SETTINGS_KEY].newValue ?? DEFAULT_SETTINGS
        );
        observer.schedule();
      }
    };
    const handleMessage = (message, _sender, sendResponse) => {
      if (message?.type !== STATUS_MESSAGE) return false;
      sendResponse(instance.status());
      return false;
    };
    globalThis[INSTANCE_KEY] = instance;
    chrome.storage.onChanged.addListener(handleStorageChange);
    chrome.runtime.onMessage.addListener(handleMessage);
    observer.start();
  }
  initialize().catch(
    (error) => console.warn("AutoSkip initialization failed.", error)
  );
})();
