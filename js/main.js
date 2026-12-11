/**
 * Relay Web Proxy client-side controller.
 * Coordinates navigation stack, address bar, toggles, localStorage bookmarks/history,
 * loading timer feedback, error views, postMessage frame bridge, and keyboard shortcuts.
 */

import { clearStatusLogs, fetchProxiedPage, getStatusLogs } from './proxy.js';
import { parseAndNormalizeUrl } from './security.js';
import {
  clearStoredHistory,
  loadBookmarks,
  loadHistory,
  loadSettings,
  saveBookmarks,
  saveHistory,
  saveSettings,
} from './storage.js';
import {
  extractHost,
  extractPageExcerpt,
  getErrorGuidance,
  renderAiChat,
  renderHistoryList,
  renderInspectorContent,
  renderQuickAccessBar,
  renderResponseMeta,
  renderSampleDestinations,
  renderStatusLogs,
} from './ui.js';

const state = {
  settings: loadSettings(),
  history: loadHistory(),
  bookmarks: loadBookmarks(),
  activeUrl: null,
  isLoading: false,
  navStack: [],
  navIndex: -1,
  telemetry: null,
  fatalError: null,
  pageContext: null,
  activeDrawer: null, // 'history' | 'inspector' | 'logs' | 'ai' | null
  logFilter: 'all', // 'all' | 'blocked' | 'errors'
  aiMessages: [], // Array<{ role: 'user' | 'model', text: string, isError?: boolean }>
  isAiLoading: false,
  aiAbortController: null,
  abortController: null,
  timerInterval: null,
};

// DOM references
const el = {
  btnHome: document.getElementById('btn-home'),
  btnBack: document.getElementById('btn-back'),
  btnForward: document.getElementById('btn-forward'),
  btnReload: document.getElementById('btn-reload'),
  btnStop: document.getElementById('btn-stop'),
  addressForm: document.getElementById('address-form'),
  addressInput: document.getElementById('address-input'),
  protocolIcon: document.getElementById('protocol-icon'),
  shortcutHint: document.getElementById('shortcut-hint'),
  btnClearInput: document.getElementById('btn-clear-input'),
  btnBookmarkToggle: document.getElementById('btn-bookmark-toggle'),
  inputError: document.getElementById('input-error'),
  topProgress: document.getElementById('top-progress'),

  btnDrawerHistory: document.getElementById('btn-drawer-history'),
  btnDrawerInspector: document.getElementById('btn-drawer-inspector'),
  btnDrawerLogs: document.getElementById('btn-drawer-logs'),
  btnDrawerAi: document.getElementById('btn-drawer-ai'),
  historyCount: document.getElementById('history-count'),
  logsAlertCount: document.getElementById('logs-alert-count'),

  toggleCookies: document.getElementById('toggle-cookies'),
  toggleScripts: document.getElementById('toggle-scripts'),
  toggleReferrer: document.getElementById('toggle-referrer'),
  transportSelect: document.getElementById('transport-select'),
  btnClearHistory: document.getElementById('btn-clear-history'),
  responseMeta: document.getElementById('response-meta'),
  quickAccessBar: document.getElementById('quick-access-bar'),

  viewportMain: document.getElementById('viewport-main'),
  warningBanner: document.getElementById('warning-banner'),
  warningBannerMessage: document.getElementById('warning-banner-message'),
  btnWarningLogs: document.getElementById('btn-warning-logs'),
  btnDismissWarning: document.getElementById('btn-dismiss-warning'),

  startView: document.getElementById('start-view'),
  sampleDestinations: document.getElementById('sample-destinations'),

  errorView: document.getElementById('error-view'),
  errorCode: document.getElementById('error-code'),
  errorHeading: document.getElementById('error-heading'),
  errorMessage: document.getElementById('error-message'),
  errorGuidance: document.getElementById('error-guidance'),
  errorUrl: document.getElementById('error-url'),
  btnErrorRetry: document.getElementById('btn-error-retry'),
  btnErrorBack: document.getElementById('btn-error-back'),
  btnErrorLogs: document.getElementById('btn-error-logs'),
  btnErrorHome: document.getElementById('btn-error-home'),

  frameContainer: document.getElementById('frame-container'),
  proxyFrame: document.getElementById('proxy-frame'),
  loadingOverlay: document.getElementById('loading-overlay'),
  loadingHost: document.getElementById('loading-host'),
  loadingUrl: document.getElementById('loading-url'),
  loadingTimer: document.getElementById('loading-timer'),
  btnCancelLoad: document.getElementById('btn-cancel-load'),

  inspectorDrawer: document.getElementById('inspector-drawer'),
  tabHistory: document.getElementById('tab-history'),
  tabInspector: document.getElementById('tab-inspector'),
  tabLogs: document.getElementById('tab-logs'),
  tabAi: document.getElementById('tab-ai'),
  btnCloseDrawer: document.getElementById('btn-close-drawer'),
  panelHistory: document.getElementById('panel-history'),
  panelInspector: document.getElementById('panel-inspector'),
  panelLogs: document.getElementById('panel-logs'),
  panelAi: document.getElementById('panel-ai'),
  historyFilter: document.getElementById('history-filter'),
  btnDrawerClearHistory: document.getElementById('btn-drawer-clear-history'),
  historyList: document.getElementById('history-list'),
  inspectorContent: document.getElementById('inspector-content'),
  btnClearLogs: document.getElementById('btn-clear-logs'),
  logsList: document.getElementById('logs-list'),
  logFilterButtons: document.querySelectorAll('[data-log-filter]'),
  aiContextTarget: document.getElementById('ai-context-target'),
  btnClearAi: document.getElementById('btn-clear-ai'),
  aiMessages: document.getElementById('ai-messages'),
  aiForm: document.getElementById('ai-form'),
  aiInput: document.getElementById('ai-input'),
  btnAiSend: document.getElementById('btn-ai-send'),
};

function getCurrentBookmarkTarget() {
  if (state.activeUrl) return state.activeUrl;
  const raw = el.addressInput.value.trim();
  if (!raw) return '';
  try {
    return parseAndNormalizeUrl(raw).href;
  } catch {
    return '';
  }
}

function isUrlBookmarked(url) {
  return Boolean(url) && state.bookmarks.some((bm) => bm.url === url);
}

function syncAddressBarControls() {
  const val = el.addressInput.value.trim();
  const isHttps = val.toLowerCase().startsWith('https://');
  el.protocolIcon.classList.toggle('https', isHttps);

  el.shortcutHint.classList.toggle('hidden', Boolean(val));
  el.btnClearInput.classList.toggle('hidden', !val);

  const bmTarget = getCurrentBookmarkTarget();
  const canBookmark = Boolean(bmTarget);
  el.btnBookmarkToggle.classList.toggle('hidden', !canBookmark);
  const bookmarked = isUrlBookmarked(bmTarget);
  el.btnBookmarkToggle.classList.toggle('bookmarked', bookmarked);
  el.btnBookmarkToggle.setAttribute(
    'aria-label',
    bookmarked ? 'Remove bookmark' : 'Bookmark this URL'
  );
  el.btnBookmarkToggle.title = bookmarked
    ? 'Remove bookmark (Alt + B)'
    : 'Bookmark URL (Alt + B)';
}

function syncNavAndOptions() {
  el.btnBack.disabled = state.navIndex <= 0;
  el.btnForward.disabled =
    state.navIndex < 0 || state.navIndex >= state.navStack.length - 1;
  el.btnReload.disabled = !state.activeUrl;

  el.btnReload.classList.toggle('hidden', state.isLoading);
  el.btnStop.classList.toggle('hidden', !state.isLoading);
  el.topProgress.classList.toggle('hidden', !state.isLoading);
  el.viewportMain.setAttribute('aria-busy', state.isLoading ? 'true' : 'false');

  // Option toggles
  const setToggle = (btn, active) => {
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
  };
  setToggle(el.toggleCookies, state.settings.disableCookies);
  setToggle(el.toggleScripts, state.settings.blockScripts);
  setToggle(el.toggleReferrer, state.settings.stripReferrer);
  el.transportSelect.value = state.settings.transportMode || 'auto';

  // Counts
  el.btnClearHistory.disabled = state.history.length === 0;
  el.btnDrawerClearHistory.disabled = state.history.length === 0;
  if (state.history.length > 0) {
    el.historyCount.textContent = `(${state.history.length})`;
    el.historyCount.classList.remove('hidden');
  } else {
    el.historyCount.classList.add('hidden');
  }

  const logs = getStatusLogs();
  el.btnClearLogs.disabled = logs.length === 0;
  const alertCount = logs.filter(
    (entry) => entry.level === 'blocked' || entry.level === 'error'
  ).length;
  if (alertCount > 0) {
    el.logsAlertCount.textContent = `(${alertCount})`;
    el.logsAlertCount.classList.remove('hidden');
  } else {
    el.logsAlertCount.classList.add('hidden');
  }

  renderResponseMeta(el.responseMeta, state.telemetry, state.isLoading);

  const bmTarget = getCurrentBookmarkTarget();
  renderQuickAccessBar(el.quickAccessBar, {
    bookmarks: state.bookmarks,
    history: state.history,
    activeUrl: state.activeUrl,
    isCurrentBookmarked: isUrlBookmarked(bmTarget),
    onNavigate: (url) => navigateTo(url, { pushStack: true }),
    onRemoveBookmark: (id) => {
      state.bookmarks = state.bookmarks.filter((b) => b.id !== id);
      saveBookmarks(state.bookmarks);
      syncAll();
    },
    onSaveCurrent: toggleCurrentBookmark,
  });
}

function syncDrawer() {
  const open = state.activeDrawer !== null;
  el.inspectorDrawer.classList.toggle('hidden', !open);

  el.btnDrawerHistory.classList.toggle('active', state.activeDrawer === 'history');
  el.btnDrawerInspector.classList.toggle('active', state.activeDrawer === 'inspector');
  el.btnDrawerLogs.classList.toggle('active', state.activeDrawer === 'logs');
  el.btnDrawerAi.classList.toggle('active', state.activeDrawer === 'ai');

  if (!open) return;

  el.tabHistory.classList.toggle('active', state.activeDrawer === 'history');
  el.tabInspector.classList.toggle('active', state.activeDrawer === 'inspector');
  el.tabLogs.classList.toggle('active', state.activeDrawer === 'logs');
  el.tabAi.classList.toggle('active', state.activeDrawer === 'ai');

  el.tabHistory.setAttribute('aria-selected', String(state.activeDrawer === 'history'));
  el.tabInspector.setAttribute('aria-selected', String(state.activeDrawer === 'inspector'));
  el.tabLogs.setAttribute('aria-selected', String(state.activeDrawer === 'logs'));
  el.tabAi.setAttribute('aria-selected', String(state.activeDrawer === 'ai'));

  el.panelHistory.classList.toggle('hidden', state.activeDrawer !== 'history');
  el.panelInspector.classList.toggle('hidden', state.activeDrawer !== 'inspector');
  el.panelLogs.classList.toggle('hidden', state.activeDrawer !== 'logs');
  el.panelAi.classList.toggle('hidden', state.activeDrawer !== 'ai');

  if (state.activeDrawer === 'history') {
    renderHistoryList(el.historyList, state.history, el.historyFilter.value, (url) => {
      navigateTo(url, { pushStack: true });
    });
  } else if (state.activeDrawer === 'inspector') {
    renderInspectorContent(el.inspectorContent, state.telemetry);
  } else if (state.activeDrawer === 'logs') {
    renderStatusLogs(el.logsList, getStatusLogs(), state.logFilter);
  } else if (state.activeDrawer === 'ai') {
    el.btnClearAi.disabled = state.aiMessages.length === 0 && !state.isAiLoading;
    el.btnAiSend.disabled = state.isAiLoading;
    el.btnAiSend.textContent = state.isAiLoading ? 'Sending...' : 'Send';
    renderAiChat(el.aiContextTarget, el.aiMessages, {
      messages: state.aiMessages,
      isThinking: state.isAiLoading,
      pageContext: state.pageContext,
      onStarterClick: (promptText) => sendAiMessage(promptText),
    });
  }
}

function syncViewport() {
  if (state.fatalError) {
    el.startView.classList.add('hidden');
    el.frameContainer.classList.add('hidden');
    el.errorView.classList.remove('hidden');

    const err = state.fatalError;
    const isBlocked =
      err.errorCode === 'ERR_BLOCKED_HOST' ||
      err.errorCode === 'ERR_BLOCKED_IP' ||
      err.errorCode === 'ERR_UNSUPPORTED_PROTOCOL';

    el.errorCode.textContent = err.errorCode || `HTTP ${err.status}`;
    el.errorHeading.textContent = isBlocked
      ? 'Request blocked by proxy policy'
      : 'Unable to load this site';
    el.errorMessage.textContent = err.error || 'The requested page could not be retrieved.';
    el.errorGuidance.textContent = getErrorGuidance(err.errorCode);
    el.errorUrl.textContent = err.finalUrl || err.requestedUrl;
    el.btnErrorBack.classList.toggle('hidden', state.navIndex <= 0);
    return;
  }

  el.errorView.classList.add('hidden');

  if (!state.activeUrl) {
    el.startView.classList.remove('hidden');
    el.frameContainer.classList.add('hidden');
    return;
  }

  el.startView.classList.add('hidden');
  el.frameContainer.classList.remove('hidden');
  el.loadingOverlay.classList.toggle('hidden', !state.isLoading);
}

function syncAll() {
  syncAddressBarControls();
  syncNavAndOptions();
  syncViewport();
  syncDrawer();
}

function setInputError(message) {
  if (!message) {
    el.inputError.classList.add('hidden');
    el.inputError.textContent = '';
    el.addressInput.classList.remove('invalid');
    return;
  }
  el.inputError.textContent = message;
  el.inputError.classList.remove('hidden');
  el.addressInput.classList.add('invalid');
}

function showWarningBanner(message) {
  if (!message) {
    el.warningBanner.classList.add('hidden');
    el.warningBannerMessage.textContent = '';
    return;
  }
  el.warningBannerMessage.textContent = message;
  el.warningBanner.classList.remove('hidden');
}

function stopLoadingTimer() {
  if (state.timerInterval !== null) {
    window.clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
}

function startLoadingTimer() {
  stopLoadingTimer();
  const started = Date.now();
  el.loadingTimer.textContent = 'Elapsed 0.0s';
  state.timerInterval = window.setInterval(() => {
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    el.loadingTimer.textContent = `Elapsed ${secs}s`;
  }, 100);
}

function appendHistoryEntry(telemetry) {
  if (!telemetry || !telemetry.finalUrl || telemetry.errorCode) return;
  const latest = state.history[0];
  if (latest && latest.url === telemetry.finalUrl && Date.now() - latest.timestamp < 3000) {
    return;
  }
  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    url: telemetry.finalUrl,
    title: telemetry.title || extractHost(telemetry.finalUrl),
    status: telemetry.status,
    elapsedMs: telemetry.elapsedMs,
    timestamp: Date.now(),
  };
  state.history = [entry, ...state.history].slice(0, 50);
  saveHistory(state.history);
}

async function navigateTo(rawInput, { pushStack = true } = {}) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    setInputError('Please enter a URL to load.');
    el.addressInput.focus();
    return;
  }

  setInputError(null);
  showWarningBanner(null);

  if (state.abortController) {
    state.abortController.abort();
  }
  const controller = new AbortController();
  state.abortController = controller;

  let displayUrl = trimmed;
  try {
    displayUrl = parseAndNormalizeUrl(trimmed).href;
  } catch {
    displayUrl = trimmed;
  }

  el.addressInput.value = displayUrl;
  state.activeUrl = displayUrl;
  state.fatalError = null;
  state.isLoading = true;

  if (pushStack) {
    const sliced = state.navStack.slice(0, state.navIndex + 1);
    if (sliced[sliced.length - 1] !== displayUrl) {
      sliced.push(displayUrl);
    }
    state.navStack = sliced;
    state.navIndex = sliced.length - 1;
  }

  el.loadingHost.textContent = `Loading ${extractHost(displayUrl)}`;
  el.loadingUrl.textContent = displayUrl;
  startLoadingTimer();
  syncAll();

  const outcome = await fetchProxiedPage(trimmed, state.settings, controller.signal);

  if (state.abortController !== controller) {
    return; // Superseded by newer navigation
  }

  stopLoadingTimer();
  state.abortController = null;
  state.isLoading = false;

  if (outcome.cancelled) {
    syncAll();
    return;
  }

  state.telemetry = outcome.telemetry;

  if (!outcome.ok) {
    state.fatalError = outcome.telemetry;
    state.pageContext = null;
    syncAll();
    return;
  }

  state.fatalError = null;
  if (outcome.telemetry.finalUrl) {
    state.activeUrl = outcome.telemetry.finalUrl;
    el.addressInput.value = outcome.telemetry.finalUrl;
    if (state.navIndex >= 0 && state.navStack[state.navIndex] === displayUrl) {
      state.navStack[state.navIndex] = outcome.telemetry.finalUrl;
    }
  }

  state.pageContext = extractPageExcerpt(
    outcome.srcdocHtml,
    outcome.telemetry.finalUrl || displayUrl,
    outcome.telemetry.title
  );

  if (outcome.telemetry.error) {
    showWarningBanner(outcome.telemetry.error);
  }

  el.proxyFrame.setAttribute(
    'referrerpolicy',
    state.settings.stripReferrer ? 'no-referrer' : 'strict-origin-when-cross-origin'
  );
  el.proxyFrame.srcdoc = outcome.srcdocHtml;

  appendHistoryEntry(outcome.telemetry);
  syncAll();
}

function cancelActiveRequest() {
  if (state.abortController) {
    state.abortController.abort();
    state.abortController = null;
  }
  stopLoadingTimer();
  state.isLoading = false;
  syncAll();
}

function goHome() {
  cancelActiveRequest();
  state.activeUrl = null;
  state.fatalError = null;
  state.telemetry = null;
  state.pageContext = null;
  el.addressInput.value = '';
  el.proxyFrame.removeAttribute('srcdoc');
  setInputError(null);
  showWarningBanner(null);
  syncAll();
}

function goBack() {
  if (state.navIndex <= 0) return;
  state.navIndex -= 1;
  navigateTo(state.navStack[state.navIndex], { pushStack: false });
}

function goForward() {
  if (state.navIndex >= state.navStack.length - 1) return;
  state.navIndex += 1;
  navigateTo(state.navStack[state.navIndex], { pushStack: false });
}

function reloadActive() {
  if (!state.activeUrl) return;
  navigateTo(state.activeUrl, { pushStack: false });
}

function toggleDrawer(tab) {
  state.activeDrawer = state.activeDrawer === tab ? null : tab;
  syncAll();
  if (state.activeDrawer === 'ai') {
    window.setTimeout(() => el.aiInput.focus(), 0);
  }
}

async function sendAiMessage(rawText) {
  const promptText = String(rawText ?? el.aiInput.value).trim();
  if (!promptText || state.isAiLoading) return;

  if (state.activeDrawer !== 'ai') {
    state.activeDrawer = 'ai';
  }

  el.aiInput.value = '';
  state.aiMessages = [...state.aiMessages, { role: 'user', text: promptText }];
  state.isAiLoading = true;

  if (state.aiAbortController) {
    state.aiAbortController.abort();
  }
  const controller = new AbortController();
  state.aiAbortController = controller;
  syncDrawer();

  try {
    const historyPayload = state.aiMessages
      .filter((m) => !m.isError)
      .slice(-16)
      .map((m) => ({ role: m.role, text: m.text }));

    const response = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: historyPayload,
        pageContext: state.pageContext,
      }),
      signal: controller.signal,
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.error || `AI request failed (${response.status}).`);
    }

    state.aiMessages = [
      ...state.aiMessages,
      { role: 'model', text: payload.reply || 'No response text returned.' },
    ];
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return;
    }
    const message =
      err instanceof Error && err.message
        ? err.message
        : 'Unable to reach the AI assistant right now.';
    state.aiMessages = [...state.aiMessages, { role: 'model', text: message, isError: true }];
  } finally {
    if (state.aiAbortController === controller) {
      state.aiAbortController = null;
      state.isAiLoading = false;
      syncDrawer();
    }
  }
}

function toggleCurrentBookmark() {
  const target = getCurrentBookmarkTarget();
  if (!target) return;

  const existing = state.bookmarks.find((b) => b.url === target);
  if (existing) {
    state.bookmarks = state.bookmarks.filter((b) => b.id !== existing.id);
  } else {
    const label =
      state.telemetry && state.telemetry.finalUrl === target && state.telemetry.title
        ? state.telemetry.title
        : extractHost(target);
    state.bookmarks = [
      {
        id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        url: target,
        label,
        createdAt: Date.now(),
      },
      ...state.bookmarks,
    ];
  }

  saveBookmarks(state.bookmarks);
  syncAll();
}

function toggleSetting(key) {
  state.settings[key] = !state.settings[key];
  saveSettings(state.settings);
  if (state.activeUrl) {
    reloadActive();
  } else {
    syncAll();
  }
}

// Wire DOM event listeners
renderSampleDestinations(el.sampleDestinations, (url) =>
  navigateTo(url, { pushStack: true })
);

el.addressForm.addEventListener('submit', (e) => {
  e.preventDefault();
  navigateTo(el.addressInput.value, { pushStack: true });
  if (el.addressInput.value.trim()) {
    el.addressInput.blur();
  }
});

el.addressInput.addEventListener('input', () => {
  setInputError(null);
  syncAddressBarControls();
});

el.addressInput.addEventListener('focus', () => {
  el.addressInput.select();
});

el.btnClearInput.addEventListener('click', () => {
  el.addressInput.value = '';
  setInputError(null);
  syncAddressBarControls();
  el.addressInput.focus();
});

el.btnBookmarkToggle.addEventListener('click', toggleCurrentBookmark);
el.btnHome.addEventListener('click', goHome);
el.btnBack.addEventListener('click', goBack);
el.btnForward.addEventListener('click', goForward);
el.btnReload.addEventListener('click', reloadActive);
el.btnStop.addEventListener('click', cancelActiveRequest);
el.btnCancelLoad.addEventListener('click', cancelActiveRequest);

el.toggleCookies.addEventListener('click', () => toggleSetting('disableCookies'));
el.toggleScripts.addEventListener('click', () => toggleSetting('blockScripts'));
el.toggleReferrer.addEventListener('click', () => toggleSetting('stripReferrer'));

el.transportSelect.addEventListener('change', () => {
  state.settings.transportMode = el.transportSelect.value;
  saveSettings(state.settings);
  if (state.activeUrl) reloadActive();
});

function handleClearHistory() {
  state.history = [];
  clearStoredHistory();
  el.btnClearHistory.textContent = 'History Cleared';
  window.setTimeout(() => {
    el.btnClearHistory.textContent = 'Clear History';
  }, 1500);
  syncAll();
}

el.btnClearHistory.addEventListener('click', handleClearHistory);
el.btnDrawerClearHistory.addEventListener('click', handleClearHistory);

el.btnClearLogs.addEventListener('click', () => {
  clearStatusLogs();
  syncAll();
});

el.btnDrawerHistory.addEventListener('click', () => toggleDrawer('history'));
el.btnDrawerInspector.addEventListener('click', () => toggleDrawer('inspector'));
el.btnDrawerLogs.addEventListener('click', () => toggleDrawer('logs'));
el.btnDrawerAi.addEventListener('click', () => toggleDrawer('ai'));
el.tabHistory.addEventListener('click', () => {
  state.activeDrawer = 'history';
  syncAll();
});
el.tabInspector.addEventListener('click', () => {
  state.activeDrawer = 'inspector';
  syncAll();
});
el.tabLogs.addEventListener('click', () => {
  state.activeDrawer = 'logs';
  syncAll();
});
el.tabAi.addEventListener('click', () => {
  state.activeDrawer = 'ai';
  syncAll();
  el.aiInput.focus();
});
el.btnCloseDrawer.addEventListener('click', () => {
  state.activeDrawer = null;
  syncAll();
});

el.btnClearAi.addEventListener('click', () => {
  if (state.aiAbortController) {
    state.aiAbortController.abort();
    state.aiAbortController = null;
  }
  state.isAiLoading = false;
  state.aiMessages = [];
  syncDrawer();
});

el.aiForm.addEventListener('submit', (e) => {
  e.preventDefault();
  sendAiMessage();
});

el.aiInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendAiMessage();
  }
});

el.historyFilter.addEventListener('input', () => {
  if (state.activeDrawer === 'history') {
    renderHistoryList(el.historyList, state.history, el.historyFilter.value, (url) =>
      navigateTo(url, { pushStack: true })
    );
  }
});

el.logFilterButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    state.logFilter = btn.dataset.logFilter || 'all';
    el.logFilterButtons.forEach((b) =>
      b.classList.toggle('active', b === btn)
    );
    if (state.activeDrawer === 'logs') {
      renderStatusLogs(el.logsList, getStatusLogs(), state.logFilter);
    }
  });
});

el.btnDismissWarning.addEventListener('click', () => showWarningBanner(null));
el.btnWarningLogs.addEventListener('click', () => {
  state.activeDrawer = 'logs';
  syncAll();
});

el.btnErrorRetry.addEventListener('click', reloadActive);
el.btnErrorBack.addEventListener('click', goBack);
el.btnErrorHome.addEventListener('click', goHome);
el.btnErrorLogs.addEventListener('click', () => {
  state.activeDrawer = 'logs';
  syncAll();
});

// Handle navigation clicks forwarded from inside the sandboxed srcdoc iframe
window.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (data.type === 'relay:navigate' && typeof data.url === 'string') {
    navigateTo(data.url, { pushStack: true });
  }
});

// Global keyboard shortcuts
window.addEventListener('keydown', (e) => {
  const target = e.target;
  const isTyping =
    target &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable);

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
    e.preventDefault();
    el.addressInput.focus();
    el.addressInput.select();
    return;
  }

  if (e.key === '/' && !isTyping && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    el.addressInput.focus();
    el.addressInput.select();
    return;
  }

  if (e.key === 'Escape') {
    if (state.isLoading) {
      e.preventDefault();
      cancelActiveRequest();
      return;
    }
    if (document.activeElement === el.addressInput) {
      el.addressInput.value = state.activeUrl || '';
      setInputError(null);
      syncAddressBarControls();
      el.addressInput.blur();
      return;
    }
    if (state.activeDrawer !== null) {
      state.activeDrawer = null;
      syncAll();
    }
    return;
  }

  if (e.altKey && !e.ctrlKey && !e.metaKey) {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      goBack();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      goForward();
    } else if (e.key.toLowerCase() === 'r') {
      e.preventDefault();
      reloadActive();
    } else if (e.key.toLowerCase() === 'h') {
      e.preventDefault();
      toggleDrawer('history');
    } else if (e.key.toLowerCase() === 'b') {
      e.preventDefault();
      toggleCurrentBookmark();
    } else if (e.key.toLowerCase() === 'a') {
      e.preventDefault();
      toggleDrawer('ai');
    }
  }
});

// Initial render
syncAll();
