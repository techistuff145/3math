/**
 * DOM rendering helpers for Relay Web Proxy.
 * Uses safe DOM creation (`createElement` + `textContent`) for all dynamic data
 * so untrusted titles, URLs, headers, and log entries cannot inject HTML.
 */

export const SAMPLE_DESTINATIONS = [
  {
    label: 'Example Domain',
    url: 'https://example.com/',
    summary: 'Minimal HTML page for quick relay checks',
  },
  {
    label: 'Wikipedia REST HTML',
    url: 'https://en.wikipedia.org/api/rest_v1/page/html/Proxy_server',
    summary: 'CORS-enabled article with rewritten relative assets & CSS',
  },
  {
    label: 'HTTPBin Headers',
    url: 'https://httpbin.org/headers',
    summary: 'Direct CORS JSON inspection of request headers',
  },
  {
    label: 'Hacker News',
    url: 'https://news.ycombinator.com/',
    summary: 'Classic link directory for relative link navigation',
  },
];

export function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatTime(ts) {
  return new Date(ts).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function extractHost(rawUrl) {
  try {
    return new URL(rawUrl).hostname;
  } catch {
    return rawUrl;
  }
}

export function getErrorGuidance(errorCode) {
  switch (errorCode) {
    case 'ETIMEDOUT':
      return 'The remote host did not finish responding within 15 seconds. It may be unreachable or throttling requests.';
    case 'ERR_BLOCKED_HOST':
    case 'ERR_BLOCKED_IP':
      return 'For safety, Relay blocks requests targeting localhost, private LAN ranges, or internal metadata endpoints.';
    case 'ERR_INVALID_URL':
    case 'ERR_EMPTY_URL':
    case 'ERR_URL_TOO_LONG':
    case 'ERR_CREDENTIALS_IN_URL':
    case 'ERR_UNSUPPORTED_PROTOCOL':
      return 'Enter a valid web address beginning with http:// or https:// without embedded credentials.';
    case 'ERR_RESPONSE_TOO_LARGE':
      return 'The target resource exceeded the 10 MB browser proxy response size limit.';
    case 'ERR_CORS_OR_NETWORK':
      return 'Direct browser fetch is restricted by CORS on this target. Switch Mode to "Auto" or "CORS Relay" to fetch cross-origin pages.';
    default:
      return 'The target server or relay could not complete this request. Try switching Mode or checking the Status Logs.';
  }
}

/**
 * Renders the Quick Destinations cards on the Start View.
 */
export function renderSampleDestinations(container, onSelect) {
  container.replaceChildren();

  for (const site of SAMPLE_DESTINATIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'destination-card';
    btn.addEventListener('click', () => onSelect(site.url));

    const body = document.createElement('div');
    body.className = 'destination-body';

    const label = document.createElement('div');
    label.className = 'destination-label';
    label.textContent = site.label;

    const url = document.createElement('div');
    url.className = 'destination-url';
    url.textContent = site.url;

    const desc = document.createElement('div');
    desc.className = 'destination-desc';
    desc.textContent = site.summary;

    body.append(label, url, desc);

    const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    arrow.setAttribute('viewBox', '0 0 24 24');
    arrow.setAttribute('fill', 'none');
    arrow.setAttribute('stroke', 'currentColor');
    arrow.setAttribute('stroke-width', '2');
    arrow.setAttribute('stroke-linecap', 'round');
    arrow.setAttribute('stroke-linejoin', 'round');
    arrow.setAttribute('aria-hidden', 'true');
    arrow.classList.add('destination-arrow');

    const p1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p1.setAttribute('d', 'M7 7h10v10');
    const p2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p2.setAttribute('d', 'M7 17 17 7');
    arrow.append(p1, p2);

    btn.append(body, arrow);
    container.appendChild(btn);
  }
}

/**
 * Renders the Quick Access Bookmarks & Recent History bar.
 */
export function renderQuickAccessBar(
  container,
  { bookmarks, history, activeUrl, isCurrentBookmarked, onNavigate, onRemoveBookmark, onSaveCurrent }
) {
  container.replaceChildren();

  const bookmarkedUrls = new Set(bookmarks.map((b) => b.url));
  const recentItems = history.filter((item) => !bookmarkedUrls.has(item.url)).slice(0, 4);

  if (bookmarks.length === 0 && recentItems.length === 0 && !activeUrl) {
    container.classList.add('hidden');
    return;
  }
  container.classList.remove('hidden');

  // Bookmarks group
  const bmGroup = document.createElement('div');
  bmGroup.className = 'quick-group';

  const bmLabel = document.createElement('span');
  bmLabel.className = 'quick-group-label';
  bmLabel.textContent = 'Bookmarks';
  bmGroup.appendChild(bmLabel);

  for (const bm of bookmarks) {
    const chip = document.createElement('div');
    chip.className = `bookmark-chip${activeUrl === bm.url ? ' active' : ''}`;

    const navBtn = document.createElement('button');
    navBtn.type = 'button';
    navBtn.className = 'bookmark-nav-btn';
    navBtn.title = bm.url;
    navBtn.textContent = bm.label;
    navBtn.addEventListener('click', () => onNavigate(bm.url));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'bookmark-del-btn';
    delBtn.setAttribute('aria-label', `Remove ${bm.label} bookmark`);
    delBtn.title = 'Remove bookmark';
    delBtn.addEventListener('click', () => onRemoveBookmark(bm.id));

    const xIcon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    xIcon.setAttribute('viewBox', '0 0 24 24');
    xIcon.setAttribute('fill', 'none');
    xIcon.setAttribute('stroke', 'currentColor');
    xIcon.setAttribute('stroke-width', '2');
    xIcon.setAttribute('aria-hidden', 'true');
    const l1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    l1.setAttribute('d', 'M18 6 6 18');
    const l2 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    l2.setAttribute('d', 'm6 6 12 12');
    xIcon.append(l1, l2);
    delBtn.appendChild(xIcon);

    chip.append(navBtn, delBtn);
    bmGroup.appendChild(chip);
  }

  if (activeUrl && !isCurrentBookmarked) {
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'save-page-btn';
    saveBtn.title = 'Bookmark current page (Alt + B)';
    saveBtn.textContent = '+ Save Page';
    saveBtn.addEventListener('click', onSaveCurrent);
    bmGroup.appendChild(saveBtn);
  }

  container.appendChild(bmGroup);

  // Recent History group
  if (recentItems.length > 0) {
    const divider = document.createElement('span');
    divider.className = 'bar-divider';
    divider.style.display = 'block';
    divider.setAttribute('aria-hidden', 'true');
    container.appendChild(divider);

    const recentGroup = document.createElement('div');
    recentGroup.className = 'quick-group';

    const recentLabel = document.createElement('span');
    recentLabel.className = 'quick-group-label';
    recentLabel.textContent = 'Recent';
    recentGroup.appendChild(recentLabel);

    for (const item of recentItems) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `recent-chip${activeUrl === item.url ? ' active' : ''}`;
      btn.title = `${item.title} (${item.url})`;
      btn.textContent = extractHost(item.url);
      btn.addEventListener('click', () => onNavigate(item.url));
      recentGroup.appendChild(btn);
    }

    container.appendChild(recentGroup);
  }
}

/**
 * Renders the Options Bar response metadata indicator.
 */
export function renderResponseMeta(container, telemetry, isLoading) {
  container.replaceChildren();

  if (isLoading) {
    const span = document.createElement('span');
    span.className = 'meta-loading';
    span.textContent = 'Fetching upstream resource...';
    container.appendChild(span);
    return;
  }

  if (!telemetry) {
    const span = document.createElement('span');
    span.className = 'meta-muted';
    span.textContent = 'Ready';
    container.appendChild(span);
    return;
  }

  const statusSpan = document.createElement('span');
  statusSpan.className =
    telemetry.status >= 200 && telemetry.status < 300
      ? 'meta-ok'
      : telemetry.status >= 300 && telemetry.status < 400
        ? 'meta-warn'
        : 'meta-err';
  statusSpan.textContent =
    telemetry.status > 0 ? `HTTP ${telemetry.status}` : telemetry.errorCode || 'BLOCKED';

  const sep1 = document.createElement('span');
  sep1.textContent = '·';
  const timeSpan = document.createElement('span');
  timeSpan.textContent = `${telemetry.elapsedMs} ms`;

  const sep2 = document.createElement('span');
  sep2.textContent = '·';
  const sizeSpan = document.createElement('span');
  sizeSpan.textContent = formatBytes(telemetry.byteLength);

  container.append(statusSpan, sep1, timeSpan, sep2, sizeSpan);

  if (telemetry.transportUsed) {
    const sep3 = document.createElement('span');
    sep3.textContent = '·';
    const modeSpan = document.createElement('span');
    modeSpan.textContent = telemetry.transportUsed;
    container.append(sep3, modeSpan);
  }
}

/**
 * Renders the History drawer panel.
 */
export function renderHistoryList(container, history, filterText, onSelectUrl) {
  container.replaceChildren();

  const q = filterText.trim().toLowerCase();
  const filtered = q
    ? history.filter(
        (item) =>
          item.url.toLowerCase().includes(q) || item.title.toLowerCase().includes(q)
      )
    : history;

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'panel-empty';
    const title = document.createElement('p');
    title.className = 'panel-empty-title';
    title.textContent = history.length === 0 ? 'No browsing history yet' : 'No matching entries';
    const desc = document.createElement('p');
    desc.className = 'panel-empty-desc';
    desc.textContent =
      history.length === 0
        ? 'Pages you visit through the proxy will appear here.'
        : 'Try adjusting your search filter.';
    empty.append(title, desc);
    container.appendChild(empty);
    return;
  }

  for (const item of filtered) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'history-row';
    row.addEventListener('click', () => onSelectUrl(item.url));

    const title = document.createElement('div');
    title.className = 'history-title';
    title.textContent = item.title || item.url;

    const url = document.createElement('div');
    url.className = 'history-url';
    url.textContent = item.url;

    const meta = document.createElement('div');
    meta.className = 'history-meta';

    const status = document.createElement('span');
    status.className =
      item.status >= 200 && item.status < 300
        ? 'meta-ok'
        : item.status >= 300 && item.status < 400
          ? 'meta-warn'
          : 'meta-err';
    status.textContent = String(item.status);

    const s1 = document.createElement('span');
    s1.textContent = '·';
    const ms = document.createElement('span');
    ms.textContent = `${item.elapsedMs} ms`;
    const s2 = document.createElement('span');
    s2.textContent = '·';
    const time = document.createElement('span');
    time.textContent = formatTime(item.timestamp);

    meta.append(status, s1, ms, s2, time);
    row.append(title, url, meta);
    container.appendChild(row);
  }
}

/**
 * Renders the Headers & Response Inspector panel.
 */
export function renderInspectorContent(container, telemetry) {
  container.replaceChildren();

  if (!telemetry) {
    const empty = document.createElement('div');
    empty.className = 'panel-empty';
    const title = document.createElement('p');
    title.className = 'panel-empty-title';
    title.textContent = 'No active response';
    const desc = document.createElement('p');
    desc.className = 'panel-empty-desc';
    desc.textContent = 'Load a page to inspect response headers, transport mode, and applied policies.';
    empty.append(title, desc);
    container.appendChild(empty);
    return;
  }

  // Overview section
  const overview = document.createElement('section');
  overview.className = 'inspector-section';

  const heading = document.createElement('h3');
  heading.className = 'inspector-heading';
  heading.textContent = 'Response Overview';
  overview.appendChild(heading);

  const list = document.createElement('div');
  list.className = 'kv-list';

  const pairs = [
    ['Status', telemetry.status > 0 ? `${telemetry.status} ${telemetry.statusText}`.trim() : telemetry.errorCode || 'Blocked'],
    ['Transport', telemetry.transportUsed || 'Client Fetch'],
    ['Latency', `${telemetry.elapsedMs} ms`],
    ['Payload', formatBytes(telemetry.byteLength)],
    ['Content-Type', telemetry.contentType || 'unknown'],
  ];

  for (const [k, v] of pairs) {
    const row = document.createElement('div');
    row.className = 'kv-row';
    const keyEl = document.createElement('span');
    keyEl.className = 'kv-key';
    keyEl.textContent = k;
    const valEl = document.createElement('span');
    valEl.className = 'kv-val';
    valEl.textContent = v;
    row.append(keyEl, valEl);
    list.appendChild(row);
  }

  const urlWrap = document.createElement('div');
  const urlLabel = document.createElement('div');
  urlLabel.className = 'kv-key';
  urlLabel.textContent = 'Final URL';
  const urlBox = document.createElement('div');
  urlBox.className = 'kv-box';
  urlBox.textContent = telemetry.finalUrl;
  urlWrap.append(urlLabel, urlBox);
  list.appendChild(urlWrap);

  overview.appendChild(list);
  container.appendChild(overview);

  // Applied Policies / Rewriter Notes
  if (telemetry.notes && telemetry.notes.length > 0) {
    const notesSec = document.createElement('section');
    notesSec.className = 'inspector-section';
    const notesHead = document.createElement('h3');
    notesHead.className = 'inspector-heading';
    notesHead.textContent = `Applied Policies (${telemetry.notes.length})`;
    notesSec.appendChild(notesHead);

    for (const note of telemetry.notes) {
      const item = document.createElement('div');
      item.className = 'header-value';
      item.style.marginBottom = '6px';
      item.textContent = `- ${note}`;
      notesSec.appendChild(item);
    }
    container.appendChild(notesSec);
  }

  // Forwarded Response Headers
  const hdrSec = document.createElement('section');
  hdrSec.className = 'inspector-section';
  const hdrHead = document.createElement('h3');
  hdrHead.className = 'inspector-heading';
  hdrHead.textContent = `Exposed Response Headers (${telemetry.headers ? telemetry.headers.length : 0})`;
  hdrSec.appendChild(hdrHead);

  if (!telemetry.headers || telemetry.headers.length === 0) {
    const none = document.createElement('p');
    none.className = 'panel-empty-desc';
    none.textContent = 'No CORS-exposed headers returned for this response.';
    hdrSec.appendChild(none);
  } else {
    for (const hdr of telemetry.headers) {
      const entry = document.createElement('div');
      entry.className = 'header-entry';
      const nameEl = document.createElement('div');
      nameEl.className = 'header-name';
      nameEl.textContent = hdr.name;
      const valEl = document.createElement('div');
      valEl.className = 'header-value';
      valEl.textContent = hdr.value;
      entry.append(nameEl, valEl);
      hdrSec.appendChild(entry);
    }
  }

  container.appendChild(hdrSec);
}

/**
 * Renders the Status Logs panel with filtering for blocked, error/timeout, and all events.
 */
export function renderStatusLogs(container, logs, activeFilter) {
  container.replaceChildren();

  const filtered =
    activeFilter === 'blocked'
      ? logs.filter((l) => l.level === 'blocked')
      : activeFilter === 'errors'
        ? logs.filter((l) => l.level === 'error' || l.level === 'warn')
        : logs;

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'panel-empty';
    const title = document.createElement('p');
    title.className = 'panel-empty-title';
    title.textContent = logs.length === 0 ? 'No request logs yet' : 'No matching log entries';
    const desc = document.createElement('p');
    desc.className = 'panel-empty-desc';
    desc.textContent = 'Blocked hosts, timeouts, invalid URLs, and loaded pages are logged here.';
    empty.append(title, desc);
    container.appendChild(empty);
    return;
  }

  for (const entry of filtered) {
    const row = document.createElement('div');
    row.className = 'log-row';

    const top = document.createElement('div');
    top.className = 'log-top';

    const badge = document.createElement('span');
    const isBlocked = entry.level === 'blocked';
    const isErr = entry.level === 'error';
    const isWarn = entry.level === 'warn';
    badge.className = `log-badge ${isBlocked ? 'blocked' : isErr ? 'err' : isWarn ? 'warn' : 'ok'}`;

    const labelPrefix = isBlocked
      ? 'BLOCKED'
      : entry.category === 'timeout'
        ? 'TIMEOUT'
        : isErr
          ? 'FAILED'
          : isWarn
            ? 'WARN'
            : 'OK';
    badge.textContent = `${labelPrefix} · ${entry.code}`;

    const time = document.createElement('span');
    time.className = 'log-time';
    time.textContent = `${entry.elapsedMs} ms · ${formatTime(entry.timestamp)}`;

    top.append(badge, time);

    const target = document.createElement('div');
    target.className = 'log-target';
    target.title = entry.target;
    target.textContent = entry.target;

    const msg = document.createElement('p');
    msg.className = 'log-msg';
    msg.textContent = entry.message;

    row.append(top, target, msg);
    container.appendChild(row);
  }
}

/**
 * Extracts a clean plain-text excerpt from proxied HTML so the AI Bot
 * can answer questions about the currently loaded page without leaking markup.
 */
export function extractPageExcerpt(html, url, title) {
  if (!html || typeof html !== 'string') return null;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const removable = doc.querySelectorAll('script, style, noscript, svg, template');
    for (const node of removable) {
      node.remove();
    }
    const rawText = (doc.body ? doc.body.textContent : doc.documentElement?.textContent) || '';
    const cleanedText = rawText.replace(/\s+/g, ' ').trim().slice(0, 6000);
    const resolvedTitle =
      (title && title.trim()) ||
      (doc.title && doc.title.trim()) ||
      extractHost(url || '');

    return {
      url: url || '',
      title: resolvedTitle,
      excerpt: cleanedText,
    };
  } catch {
    return url ? { url, title: title || extractHost(url), excerpt: '' } : null;
  }
}

function appendFormattedText(container, text) {
  const parts = String(text || '').split(/(`[^`\n]+`)/g);
  for (const part of parts) {
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      const code = document.createElement('code');
      code.className = 'ai-inline-code';
      code.textContent = part.slice(1, -1);
      container.appendChild(code);
    } else if (part) {
      container.appendChild(document.createTextNode(part));
    }
  }
}

/**
 * Renders the AI Assistant context header and chat messages safely without innerHTML.
 */
export function renderAiChat(
  contextTargetEl,
  messagesEl,
  { messages, isThinking, pageContext, onStarterClick }
) {
  if (pageContext && pageContext.url) {
    const host = extractHost(pageContext.url);
    contextTargetEl.textContent =
      pageContext.title && pageContext.title !== host
        ? `${pageContext.title} (${host})`
        : host;
    contextTargetEl.title = pageContext.url;
  } else {
    contextTargetEl.textContent = 'General chat · No page loaded';
    contextTargetEl.title = '';
  }

  messagesEl.replaceChildren();

  if (messages.length === 0 && !isThinking) {
    const welcome = document.createElement('div');
    welcome.className = 'ai-welcome';

    const title = document.createElement('p');
    title.className = 'ai-welcome-title';
    title.textContent = pageContext && pageContext.url
      ? `Ask about ${extractHost(pageContext.url)}`
      : 'Relay AI Assistant';

    const desc = document.createElement('p');
    desc.className = 'ai-welcome-desc';
    desc.textContent = pageContext && pageContext.url
      ? 'I can summarize this proxied page, pull out key points, or help troubleshoot loading and CORS issues.'
      : 'Load any page through the proxy to ask questions about its content, or chat about web requests and proxy diagnostics.';

    const starters = document.createElement('div');
    starters.className = 'ai-starters';

    const prompts = pageContext && pageContext.url
      ? [
          'Summarize this page in 3 bullet points.',
          'What are the main takeaways and links or actions on this page?',
          'Explain any privacy or script considerations for this site.',
        ]
      : [
          'How does Relay rewrite relative links and CSS assets?',
          'Why do some sites fail in Direct Fetch mode and need CORS Relay?',
          'Suggest a few public sites to test proxy rendering.',
        ];

    for (const promptText of prompts) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ai-starter-btn';
      btn.textContent = promptText;
      btn.addEventListener('click', () => onStarterClick(promptText));
      starters.appendChild(btn);
    }

    welcome.append(title, desc, starters);
    messagesEl.appendChild(welcome);
    return;
  }

  for (const msg of messages) {
    const card = document.createElement('div');
    const roleClass = msg.isError ? 'error' : msg.role === 'user' ? 'user' : 'assistant';
    card.className = `ai-msg ${roleClass}`;

    const roleLabel = document.createElement('div');
    roleLabel.className = 'ai-msg-role';
    roleLabel.textContent = msg.isError ? 'Error' : msg.role === 'user' ? 'You' : 'Relay AI';

    const body = document.createElement('div');
    body.className = 'ai-msg-body';
    appendFormattedText(body, msg.text);

    card.append(roleLabel, body);
    messagesEl.appendChild(card);
  }

  if (isThinking) {
    const pending = document.createElement('div');
    pending.className = 'ai-msg thinking';

    const roleLabel = document.createElement('div');
    roleLabel.className = 'ai-msg-role';
    roleLabel.textContent = 'Relay AI';

    const body = document.createElement('div');
    body.className = 'ai-msg-body';
    body.textContent = 'Thinking...';

    pending.append(roleLabel, body);
    messagesEl.appendChild(pending);
  }

  messagesEl.scrollTop = messagesEl.scrollHeight;
}

