/**
 * Client-side URL validation and network policy guard.
 * Restricts navigation to HTTP/HTTPS URLs and blocks loopback, private LAN,
 * link-local, and internal hostnames without exposing sensitive details.
 */

export class ProxyValidationError extends Error {
  /**
   * @param {string} message
   * @param {string} code
   * @param {number} statusCode
   */
  constructor(message, code, statusCode = 400) {
    super(message);
    this.name = 'ProxyValidationError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
]);

/**
 * Checks whether an IPv4 literal belongs to loopback, private, link-local, or reserved space.
 * @param {string} ip
 * @returns {boolean}
 */
function isPrivateOrReservedIPv4(ip) {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }

  const [a, b, c] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

/**
 * Checks whether an IPv6 literal is loopback, unspecified, link-local, ULA, or mapped IPv4.
 * @param {string} rawIp
 * @returns {boolean}
 */
function isPrivateOrReservedIPv6(rawIp) {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (ip === '::' || ip === '::1') return true;
  if (ip.startsWith('::ffff:')) {
    const suffix = ip.slice(7);
    if (/^\d+\.\d+\.\d+\.\d+$/.test(suffix)) {
      return isPrivateOrReservedIPv4(suffix);
    }
    return true;
  }
  if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
  if (/^fe[89ab]/.test(ip)) return true;
  if (ip.startsWith('ff')) return true;
  return false;
}

/**
 * Parses and normalizes user URL input into a valid HTTP(S) URL object.
 * @param {string} rawInput
 * @returns {URL}
 */
export function parseAndNormalizeUrl(rawInput) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    throw new ProxyValidationError('Please enter a URL to load.', 'ERR_EMPTY_URL', 400);
  }

  if (trimmed.length > 2048) {
    throw new ProxyValidationError(
      'URL exceeds maximum length of 2048 characters.',
      'ERR_URL_TOO_LONG',
      400
    );
  }

  if (/\s/.test(trimmed)) {
    throw new ProxyValidationError(
      'URLs cannot contain whitespace. Enter a valid web address.',
      'ERR_INVALID_URL',
      400
    );
  }

  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed) && !/^https?:/i.test(trimmed)) {
    throw new ProxyValidationError(
      'Only HTTP and HTTPS URLs are supported by the proxy.',
      'ERR_UNSUPPORTED_PROTOCOL',
      400
    );
  }

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new ProxyValidationError(
      'The entered address could not be parsed as a valid URL.',
      'ERR_INVALID_URL',
      400
    );
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ProxyValidationError(
      'Only HTTP and HTTPS protocols are permitted.',
      'ERR_UNSUPPORTED_PROTOCOL',
      400
    );
  }

  if (!parsed.hostname) {
    throw new ProxyValidationError('URL must contain a valid hostname.', 'ERR_INVALID_URL', 400);
  }

  if (parsed.username || parsed.password) {
    throw new ProxyValidationError(
      'URLs containing embedded credentials are not permitted.',
      'ERR_CREDENTIALS_IN_URL',
      400
    );
  }

  return parsed;
}

/**
 * Blocks loopback, private LAN, and internal hostnames before fetching.
 * @param {URL} url
 */
export function assertAllowedTarget(url) {
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new ProxyValidationError(
      'Requests to local or internal hostnames are blocked by proxy policy.',
      'ERR_BLOCKED_HOST',
      403
    );
  }

  // IPv4 literal check
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
    if (isPrivateOrReservedIPv4(hostname)) {
      throw new ProxyValidationError(
        'Requests to loopback, private, or reserved IP addresses are blocked by proxy policy.',
        'ERR_BLOCKED_IP',
        403
      );
    }
    return;
  }

  // IPv6 literal check
  if (hostname.includes(':')) {
    if (isPrivateOrReservedIPv6(hostname)) {
      throw new ProxyValidationError(
        'Requests to loopback, link-local, or reserved IPv6 addresses are blocked by proxy policy.',
        'ERR_BLOCKED_IP',
        403
      );
    }
  }
}
