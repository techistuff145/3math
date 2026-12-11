/**
 * Client-side localStorage persistence for proxy settings, browsing history, and bookmarks.
 */

const SETTINGS_KEY = 'relay_proxy_settings';
const HISTORY_KEY = 'relay_proxy_history';
const BOOKMARKS_KEY = 'relay_proxy_bookmarks';
const MAX_HISTORY_ITEMS = 50;

export const DEFAULT_SETTINGS = {
  disableCookies: true,
  blockScripts: false,
  stripReferrer: true,
  transportMode: 'auto', // 'auto' | 'direct' | 'relay'
};

export const STARTER_BOOKMARKS = [
  {
    id: 'bm-example',
    url: 'https://example.com/',
    label: 'Example',
    createdAt: 1,
  },
  {
    id: 'bm-wiki',
    url: 'https://en.wikipedia.org/wiki/Proxy_server',
    label: 'Wikipedia',
    createdAt: 2,
  },
  {
    id: 'bm-httpbin',
    url: 'https://httpbin.org/headers',
    label: 'HTTPBin',
    createdAt: 3,
  },
];

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveHistory(history) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, MAX_HISTORY_ITEMS)));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearStoredHistory() {
  try {
    localStorage.removeItem(HISTORY_KEY);
  } catch {
    // Ignore
  }
}

export function loadBookmarks() {
  try {
    const raw = localStorage.getItem(BOOKMARKS_KEY);
    if (raw === null) return [...STARTER_BOOKMARKS];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [...STARTER_BOOKMARKS];
  } catch {
    return [...STARTER_BOOKMARKS];
  }
}

export function saveBookmarks(bookmarks) {
  try {
    localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(bookmarks));
  } catch {
    // Ignore storage quota errors
  }
}
