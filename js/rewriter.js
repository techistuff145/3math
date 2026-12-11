/**
 * Client-side HTML and CSS rewriting engine powered by DOMParser.
 * Resolves relative links, images, srcset attributes, SVG references, and CSS url() paths
 * so external web pages render accurately inside a sandboxed `<iframe srcdoc>`.
 */

const SKIPPED_SCHEMES_RE = /^(?:data:|blob:|mailto:|tel:|sms:|javascript:|about:|#)/i;
const MAX_INLINED_STYLESHEETS = 10;

/**
 * Resolves a raw relative, root-relative, or protocol-relative URL against `baseUrl`.
 * @param {string | null | undefined} rawValue
 * @param {string} baseUrl
 * @param {boolean} blockScripts
 * @returns {string | null | undefined}
 */
export function resolveResourceUrl(rawValue, baseUrl, blockScripts = false) {
  if (!rawValue) return rawValue;
  const trimmed = rawValue.trim();
  if (!trimmed) return rawValue;

  if (SKIPPED_SCHEMES_RE.test(trimmed)) {
    if (blockScripts && /^javascript:/i.test(trimmed)) {
      return '#';
    }
    return rawValue;
  }

  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return rawValue;
    }
    return resolved.href;
  } catch {
    return rawValue;
  }
}

/**
 * Rewrites responsive `srcset` attributes while preserving CDN URLs containing commas.
 * @param {string} srcsetValue
 * @param {string} baseUrl
 * @returns {string}
 */
export function rewriteSrcset(srcsetValue, baseUrl) {
  const candidates = [];
  const tokenRe = /\s*([^\s,][^\s]*(?:,[^\s,]+)*)(?:\s+(\d+(?:\.\d+)?[wx]))?\s*(?:,|$)/g;
  let match;

  while ((match = tokenRe.exec(srcsetValue)) !== null) {
    const rawUrl = match[1];
    const descriptor = match[2];
    if (!rawUrl) break;
    const resolved = resolveResourceUrl(rawUrl, baseUrl) ?? rawUrl;
    candidates.push(descriptor ? `${resolved} ${descriptor}` : resolved);
    if (match.index === tokenRe.lastIndex) {
      tokenRe.lastIndex++;
    }
  }

  return candidates.length > 0 ? candidates.join(', ') : srcsetValue;
}

/**
 * Rewrites CSS `url(...)` and `@import` paths against `baseUrl` so background images,
 * fonts, and imported rules resolve cleanly from `about:srcdoc`.
 * @param {string} cssText
 * @param {string} baseUrl
 * @returns {string}
 */
export function rewriteCss(cssText, baseUrl) {
  let result = cssText.replace(
    /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s][^)]*))\s*\)/gi,
    (match, dq, sq, uq) => {
      const rawUrl = (dq ?? sq ?? uq ?? '').trim();
      if (!rawUrl || SKIPPED_SCHEMES_RE.test(rawUrl)) {
        return match;
      }
      const resolved = resolveResourceUrl(rawUrl, baseUrl);
      if (!resolved || resolved === rawUrl) return match;
      return `url("${resolved}")`;
    }
  );

  result = result.replace(/@import\s+(?:"([^"]+)"|'([^']+)')/gi, (match, dq, sq) => {
    const rawUrl = (dq ?? sq ?? '').trim();
    if (!rawUrl || SKIPPED_SCHEMES_RE.test(rawUrl)) {
      return match;
    }
    const resolved = resolveResourceUrl(rawUrl, baseUrl);
    if (!resolved || resolved === rawUrl) return match;
    return `@import "${resolved}"`;
  });

  return result;
}

/**
 * Builds the small link & form forwarding bridge script injected inside the sandboxed iframe
 * so clicking links or submitting GET forms navigates via the client-side proxy.
 * @param {string} finalUrl
 * @returns {string}
 */
function buildFrameBridgeScript(finalUrl) {
  const safeBase = JSON.stringify(finalUrl).replace(/</g, '\\u003c');
  return `(function() {
  var BASE_URL = ${safeBase};

  document.addEventListener('click', function(evt) {
    var el = evt.target;
    while (el && el.tagName !== 'A') {
      el = el.parentElement;
    }
    if (!el) return;
    var href = el.getAttribute('href');
    if (!href || href.charAt(0) === '#' || /^(?:javascript:|mailto:|tel:|data:|blob:)/i.test(href)) {
      return;
    }
    try {
      var next = new URL(href, BASE_URL);
      if (next.protocol === 'http:' || next.protocol === 'https:') {
        evt.preventDefault();
        window.parent.postMessage({ type: 'relay:navigate', url: next.href }, '*');
      }
    } catch (e) {}
  }, true);

  document.addEventListener('submit', function(evt) {
    var form = evt.target;
    if (!form || form.tagName !== 'FORM') return;
    var method = (form.getAttribute('method') || 'get').toLowerCase();
    if (method !== 'get') return;
    evt.preventDefault();
    try {
      var action = form.getAttribute('action') || BASE_URL;
      var target = new URL(action, BASE_URL);
      var data = new FormData(form);
      data.forEach(function(val, key) {
        if (typeof val === 'string') target.searchParams.set(key, val);
      });
      window.parent.postMessage({ type: 'relay:navigate', url: target.href }, '*');
    } catch (e) {}
  }, true);
})();`;
}

/**
 * Parses and rewrites an HTML string completely in the browser, resolving relative links,
 * rewriting CSS `url()` rules, optionally inlining external stylesheets, and sanitizing scripts.
 *
 * @param {string} html
 * @param {string} finalUrl
 * @param {{ blockScripts: boolean, stripReferrer: boolean }} options
 * @param {(sheetUrl: string) => Promise<string | null>} fetchStylesheet
 */
export async function rewriteHtmlDocument(html, finalUrl, options, fetchStylesheet) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  // Resolve <base href="..."> if present, then remove it so srcdoc behaves predictably
  let effectiveBase = finalUrl;
  const baseEl = doc.querySelector('base[href]');
  if (baseEl) {
    const baseHref = baseEl.getAttribute('href');
    if (baseHref) {
      try {
        effectiveBase = new URL(baseHref, finalUrl).href;
      } catch {
        effectiveBase = finalUrl;
      }
    }
    doc.querySelectorAll('base').forEach((el) => el.remove());
  }

  const title = (doc.title || '').trim() || new URL(finalUrl).hostname;

  // Rewrite standard links and icons
  doc.querySelectorAll('a[href], area[href], link[href]').forEach((el) => {
    const rewritten = resolveResourceUrl(el.getAttribute('href'), effectiveBase, options.blockScripts);
    if (rewritten) el.setAttribute('href', rewritten);
    el.removeAttribute('integrity');
    if (el.tagName === 'A') {
      el.setAttribute('target', '_self');
    }
    if (options.stripReferrer) {
      el.setAttribute('referrerpolicy', 'no-referrer');
    }
  });

  // Rewrite SVG references while skipping #fragment symbols
  doc.querySelectorAll('use, image').forEach((el) => {
    const href = el.getAttribute('href');
    if (href) {
      const rewritten = resolveResourceUrl(href, effectiveBase);
      if (rewritten) el.setAttribute('href', rewritten);
    }
    const xlinkHref = el.getAttribute('xlink:href');
    if (xlinkHref) {
      const rewritten = resolveResourceUrl(xlinkHref, effectiveBase);
      if (rewritten) el.setAttribute('xlink:href', rewritten);
    }
  });

  // Rewrite src & lazy data-src attributes
  doc
    .querySelectorAll(
      'img[src], script[src], iframe[src], source[src], video[src], audio[src], track[src], embed[src], input[src]'
    )
    .forEach((el) => {
      const rewritten = resolveResourceUrl(el.getAttribute('src'), effectiveBase);
      if (rewritten) el.setAttribute('src', rewritten);
      el.removeAttribute('integrity');
      if (options.stripReferrer) {
        el.setAttribute('referrerpolicy', 'no-referrer');
      }
    });

  doc.querySelectorAll('img[data-src], source[data-src]').forEach((el) => {
    const rewritten = resolveResourceUrl(el.getAttribute('data-src'), effectiveBase);
    if (rewritten) el.setAttribute('data-src', rewritten);
  });

  // Rewrite srcset & data-srcset
  doc.querySelectorAll('img[srcset], source[srcset]').forEach((el) => {
    const val = el.getAttribute('srcset');
    if (val) el.setAttribute('srcset', rewriteSrcset(val, effectiveBase));
  });

  doc.querySelectorAll('img[data-srcset], source[data-srcset]').forEach((el) => {
    const val = el.getAttribute('data-srcset');
    if (val) el.setAttribute('data-srcset', rewriteSrcset(val, effectiveBase));
  });

  doc.querySelectorAll('link[imagesrcset]').forEach((el) => {
    const val = el.getAttribute('imagesrcset');
    if (val) el.setAttribute('imagesrcset', rewriteSrcset(val, effectiveBase));
  });

  doc.querySelectorAll('video[poster]').forEach((el) => {
    const rewritten = resolveResourceUrl(el.getAttribute('poster'), effectiveBase);
    if (rewritten) el.setAttribute('poster', rewritten);
  });

  doc.querySelectorAll('object[data]').forEach((el) => {
    const rewritten = resolveResourceUrl(el.getAttribute('data'), effectiveBase);
    if (rewritten) el.setAttribute('data', rewritten);
  });

  doc.querySelectorAll('form[action]').forEach((el) => {
    const rewritten = resolveResourceUrl(el.getAttribute('action'), effectiveBase);
    if (rewritten) el.setAttribute('action', rewritten);
  });

  // Rewrite inline style attributes and <style> blocks
  doc.querySelectorAll('[style]').forEach((el) => {
    const styleText = el.getAttribute('style');
    if (styleText) {
      el.setAttribute('style', rewriteCss(styleText, effectiveBase));
    }
  });

  doc.querySelectorAll('style').forEach((el) => {
    if (el.textContent) {
      el.textContent = rewriteCss(el.textContent, effectiveBase);
    }
  });

  // Fetch & inline external stylesheets so relative CSS url() assets render accurately inside srcdoc
  let inlinedSheetsCount = 0;
  if (typeof fetchStylesheet === 'function') {
    const sheetLinks = Array.from(doc.querySelectorAll('link[rel~="stylesheet"][href]')).slice(
      0,
      MAX_INLINED_STYLESHEETS
    );

    await Promise.all(
      sheetLinks.map(async (linkEl) => {
        const sheetUrl = linkEl.getAttribute('href');
        if (!sheetUrl || !/^https?:\/\//i.test(sheetUrl)) return;
        const cssText = await fetchStylesheet(sheetUrl);
        if (cssText === null) return;

        const styleEl = doc.createElement('style');
        styleEl.setAttribute('data-relay-inlined', '1');
        const media = linkEl.getAttribute('media');
        if (media) styleEl.setAttribute('media', media);
        styleEl.textContent = rewriteCss(cssText, sheetUrl);
        linkEl.replaceWith(styleEl);
        inlinedSheetsCount++;
      })
    );
  }

  // Strip upstream scripts & inline event handlers when Block Scripts is enabled
  let strippedScriptsCount = 0;
  if (options.blockScripts) {
    const scripts = doc.querySelectorAll('script');
    strippedScriptsCount = scripts.length;
    scripts.forEach((s) => s.remove());

    doc.querySelectorAll('*').forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        if (attr.name.toLowerCase().startsWith('on')) {
          el.removeAttribute(attr.name);
        }
      }
    });
  }

  // Always inject our tiny navigation bridge so clicking links navigates inside the proxy
  const bridge = doc.createElement('script');
  bridge.setAttribute('data-relay-bridge', '1');
  bridge.textContent = buildFrameBridgeScript(finalUrl);
  (doc.head || doc.documentElement).prepend(bridge);

  return {
    html: '<!doctype html>\n' + doc.documentElement.outerHTML,
    title,
    strippedScriptsCount,
    inlinedSheetsCount,
  };
}
