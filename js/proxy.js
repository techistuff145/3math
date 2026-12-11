/**
 * Client-side proxy fetch engine, sanitized error classifier, and status log manager.
 * Handles direct browser fetches, optional public CORS relay fallback, timeouts,
 * asset fetching, and clear status logging without leaking sensitive internals.
 */

import { rewriteCss, rewriteHtmlDocument } from './rewriter.js';
import {
  ProxyValidationError,
  assertAllowedTarget,
  parseAndNormalizeUrl,
} from './security.js';

const FETCH_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_LOGS = 120;

const PUBLIC_RELAYS = [
  {
    name: 'AllOrigins',
    buildUrl: (targetUrl) =>
      `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`,
  },
  {
    name: 'CodeTabs',
    buildUrl: (targetUrl) =>
      `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(targetUrl)}`,
  },
];

/** In-memory session status logs */
let statusLogs = [];

export function getStatusLogs() {
  return statusLogs;
}

export function clearStatusLogs() {
  statusLogs = [];
}

function sanitizeLogTarget(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '(empty)';
  try {
    const parsed = new URL(trimmed);
    parsed.username = '';
    parsed.password = '';
    return parsed.href.slice(0, 320);
  } catch {
    return trimmed.slice(0, 180);
  }
}

function appendLog(entry) {
  statusLogs = [
    {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: Date.now(),
      ...entry,
    },
    ...statusLogs,
  ].slice(0, MAX_LOGS);
}

/**
 * Maps browser fetch / validation errors into clean, user-friendly diagnostics
 * without exposing raw internal stack traces or sensitive details.
 */
function classifyError(err, modeUsed) {
  if (err instanceof ProxyValidationError) {
    const isBlocked =
      err.code === 'ERR_BLOCKED_HOST' ||
      err.code === 'ERR_BLOCKED_IP' ||
      err.code === 'ERR_UNSUPPORTED_PROTOCOL';
    const isValidation =
      err.code === 'ERR_EMPTY_URL' ||
      err.code === 'ERR_URL_TOO_LONG' ||
      err.code === 'ERR_INVALID_URL' ||
      err.code === 'ERR_CREDENTIALS_IN_URL';

    return {
      code: err.code,
      message: err.message,
      status: err.statusCode,
      level: isBlocked ? 'blocked' : 'error',
      category: isBlocked ? 'security' : isValidation ? 'validation' : 'document',
    };
  }

  if (err && (err.name === 'AbortError' || err.name === 'TimeoutError' || err.code === 'ETIMEDOUT')) {
    return {
      code: 'ETIMEDOUT',
      message: 'The request timed out after 15 seconds waiting for a response.',
      status: 504,
      level: 'error',
      category: 'timeout',
    };
  }

  if (err && err.code === 'ERR_RESPONSE_TOO_LARGE') {
    return {
      code: 'ERR_RESPONSE_TOO_LARGE',
      message: 'The target response exceeded the 10 MB browser proxy size limit.',
      status: 413,
      level: 'blocked',
      category: 'security',
    };
  }

  if (modeUsed === 'direct') {
    return {
      code: 'ERR_CORS_OR_NETWORK',
      message:
        'Blocked by browser CORS policy or network unreachable. Switch Mode to "Auto" or "CORS Relay" to fetch cross-origin sites.',
      status: 0,
      level: 'error',
      category: 'document',
    };
  }

  return {
    code: 'ERR_UPSTREAM_FETCH',
    message:
      'Could not retrieve the requested site. The target may be offline, blocking relay requests, or unreachable from this browser.',
    status: 502,
    level: 'error',
    category: 'document',
  };
}

/**
 * Combines a user cancel AbortSignal with a 15-second timeout signal.
 */
function createTimedSignal(userSignal) {
  const controller = new AbortController();
  let timedOut = false;

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, FETCH_TIMEOUT_MS);

  const onUserAbort = () => controller.abort();
  if (userSignal) {
    if (userSignal.aborted) {
      controller.abort();
    } else {
      userSignal.addEventListener('abort', onUserAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      window.clearTimeout(timer);
      if (userSignal) userSignal.removeEventListener('abort', onUserAbort);
    },
  };
}

/**
 * Reads a fetch Response body safely with a 10 MB cap.
 */
async function readBoundedText(response) {
  const lenHeader = response.headers.get('content-length');
  if (lenHeader && Number.parseInt(lenHeader, 10) > MAX_RESPONSE_BYTES) {
    const err = new Error('Too large');
    err.code = 'ERR_RESPONSE_TOO_LARGE';
    throw err;
  }

  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > MAX_RESPONSE_BYTES) {
    const err = new Error('Too large');
    err.code = 'ERR_RESPONSE_TOO_LARGE';
    throw err;
  }

  return {
    text: new TextDecoder('utf-8', { fatal: false }).decode(buffer),
    byteLength: buffer.byteLength,
  };
}

/**
 * Executes a single direct or CORS-relayed fetch.
 */
async function fetchViaTransport(targetUrl, transport, options, userSignal) {
  const timed = createTimedSignal(userSignal);
  try {
    const fetchUrl = transport.buildUrl ? transport.buildUrl(targetUrl) : targetUrl;
    const response = await fetch(fetchUrl, {
      method: 'GET',
      mode: 'cors',
      credentials: options.disableCookies ? 'omit' : 'same-origin',
      referrerPolicy: options.stripReferrer
        ? 'no-referrer'
        : 'strict-origin-when-cross-origin',
      signal: timed.signal,
    });
    const payload = await readBoundedText(response);
    return { response, ...payload };
  } catch (err) {
    if (timed.didTimeout()) {
      const timeoutErr = new Error('Timed out');
      timeoutErr.code = 'ETIMEDOUT';
      throw timeoutErr;
    }
    throw err;
  } finally {
    timed.cleanup();
  }
}

/**
 * Fetches a target URL using the selected mode (`auto`, `direct`, or `relay`),
 * rewrites HTML/CSS assets, and returns structured telemetry + sanitized doc HTML.
 */
export async function fetchProxiedPage(rawUrl, options, userSignal) {
  const startedAt = Date.now();
  let parsedUrl;

  try {
    parsedUrl = parseAndNormalizeUrl(rawUrl);
    assertAllowedTarget(parsedUrl);
  } catch (err) {
    const classified = classifyError(err, options.transportMode);
    appendLog({
      level: classified.level,
      category: classified.category,
      code: classified.code,
      target: sanitizeLogTarget(rawUrl),
      message: classified.message,
      status: classified.status,
      elapsedMs: Date.now() - startedAt,
    });
    return {
      ok: false,
      cancelled: false,
      telemetry: {
        requestedUrl: rawUrl,
        finalUrl: sanitizeLogTarget(rawUrl),
        title: classified.level === 'blocked' ? 'Request Blocked' : 'Invalid URL',
        status: classified.status,
        statusText: classified.code,
        contentType: 'text/html',
        elapsedMs: Date.now() - startedAt,
        byteLength: 0,
        transportUsed: options.transportMode,
        headers: [],
        notes: [],
        error: classified.message,
        errorCode: classified.code,
      },
    };
  }

  const targetHref = parsedUrl.href;
  const transports =
    options.transportMode === 'direct'
      ? [{ name: 'Direct', buildUrl: null }]
      : options.transportMode === 'relay'
        ? PUBLIC_RELAYS
        : [{ name: 'Direct', buildUrl: null }, ...PUBLIC_RELAYS];

  let lastError = null;
  let result = null;
  let transportUsed = transports[0].name;

  for (const transport of transports) {
    if (userSignal?.aborted) {
      return { ok: false, cancelled: true, telemetry: null };
    }

    try {
      transportUsed = transport.name;
      result = await fetchViaTransport(targetHref, transport, options, userSignal);
      break;
    } catch (err) {
      if (userSignal?.aborted) {
        return { ok: false, cancelled: true, telemetry: null };
      }
      lastError = err;
      // Do not fall back to another transport if the request timed out or exceeded size limit
      if (err && (err.code === 'ETIMEDOUT' || err.code === 'ERR_RESPONSE_TOO_LARGE')) {
        break;
      }
    }
  }

  if (!result) {
    const classified = classifyError(lastError, options.transportMode);
    const elapsedMs = Date.now() - startedAt;
    appendLog({
      level: classified.level,
      category: classified.category,
      code: classified.code,
      target: sanitizeLogTarget(targetHref),
      message: classified.message,
      status: classified.status,
      elapsedMs,
    });
    return {
      ok: false,
      cancelled: false,
      telemetry: {
        requestedUrl: rawUrl,
        finalUrl: targetHref,
        title: 'Connection Failed',
        status: classified.status,
        statusText: classified.code,
        contentType: 'text/html',
        elapsedMs,
        byteLength: 0,
        transportUsed,
        headers: [],
        notes: [],
        error: classified.message,
        errorCode: classified.code,
      },
    };
  }

  const { response, text, byteLength } = result;
  const rawContentType = (response.headers.get('content-type') || 'text/html').toLowerCase();
  const cleanMime = rawContentType.split(';')[0].trim();
  const finalUrl =
    transportUsed === 'Direct' && response.url ? response.url : targetHref;

  const headersList = [];
  response.headers.forEach((value, name) => {
    if (name.toLowerCase() === 'set-cookie') return;
    headersList.push({ name: name.toLowerCase(), value });
  });

  // Helper to fetch external CSS stylesheets using the active transport
  const fetchStylesheet = async (sheetUrl) => {
    try {
      const sheetParsed = parseAndNormalizeUrl(sheetUrl);
      assertAllowedTarget(sheetParsed);
      const activeTransport =
        transports.find((t) => t.name === transportUsed) || transports[0];
      const fetched = await fetchViaTransport(
        sheetParsed.href,
        activeTransport,
        options,
        userSignal
      );
      if (!fetched.response.ok) return null;
      return fetched.text;
    } catch {
      return null;
    }
  };

  let srcdocHtml = '';
  let pageTitle = parsedUrl.hostname;
  const notes = [];

  if (options.disableCookies) notes.push('Credentials omitted (cookies disabled)');
  if (options.stripReferrer) notes.push('Referrer policy: no-referrer');
  notes.push(`Transport: ${transportUsed}`);

  if (cleanMime.includes('text/html') || cleanMime.includes('application/xhtml+xml')) {
    const rewritten = await rewriteHtmlDocument(
      text,
      finalUrl,
      {
        blockScripts: options.blockScripts,
        stripReferrer: options.stripReferrer,
      },
      fetchStylesheet
    );
    srcdocHtml = rewritten.html;
    pageTitle = rewritten.title;
    if (rewritten.inlinedSheetsCount > 0) {
      notes.push(`Inlined ${rewritten.inlinedSheetsCount} rewritten stylesheet(s)`);
    }
    if (rewritten.strippedScriptsCount > 0) {
      notes.push(`Stripped ${rewritten.strippedScriptsCount} script tag(s)`);
    }
  } else if (cleanMime.includes('text/css')) {
    const rewrittenCss = rewriteCss(text, finalUrl);
    pageTitle = `${parsedUrl.hostname} (CSS)`;
    srcdocHtml = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;padding:20px;background:#0b0e14;color:#e2e8f0;font-family:ui-monospace,Menlo,monospace;font-size:13px;white-space:pre-wrap;word-break:break-word;}</style></head><body></body><script>document.body.textContent=${JSON.stringify(rewrittenCss).replace(/</g, '\\u003c')};</script></html>`;
  } else {
    // Safe plain-text / JSON viewer inside sandboxed srcdoc
    pageTitle = `${parsedUrl.hostname} (${cleanMime || 'text'})`;
    srcdocHtml = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;padding:20px;background:#0b0e14;color:#e2e8f0;font-family:ui-monospace,Menlo,monospace;font-size:13px;white-space:pre-wrap;word-break:break-word;}</style></head><body></body><script>document.body.textContent=${JSON.stringify(text).replace(/</g, '\\u003c')};</script></html>`;
  }

  const elapsedMs = Date.now() - startedAt;
  const isUpstreamError = response.status >= 400;

  appendLog({
    level: isUpstreamError ? 'warn' : 'info',
    category: 'document',
    code: `HTTP_${response.status}`,
    target: sanitizeLogTarget(finalUrl),
    message: isUpstreamError
      ? `Upstream responded with HTTP ${response.status}`
      : `Loaded ${cleanMime || 'document'} via ${transportUsed}`,
    status: response.status,
    elapsedMs,
  });

  return {
    ok: true,
    cancelled: false,
    srcdocHtml,
    telemetry: {
      requestedUrl: rawUrl,
      finalUrl,
      title: pageTitle,
      status: response.status,
      statusText: response.statusText || '',
      contentType: cleanMime,
      elapsedMs,
      byteLength,
      transportUsed,
      headers: headersList,
      notes,
      error: isUpstreamError
        ? `Remote server responded with HTTP ${response.status}`
        : undefined,
      errorCode: isUpstreamError ? `HTTP_${response.status}` : undefined,
    },
  };
}
