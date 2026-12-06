import { isIP } from 'net';

import type { TServerKey } from '../i18n/keys.ts';

/**
 * Проверяет, является ли IP-адрес приватным, loopback или зарезервированным.
 * Поддерживает IPv4 и IPv6.
 */
function isPrivateOrReservedIP(ip: string): boolean {
  // Убираем скобки для IPv6 вида [::1]
  const clean = ip.startsWith('[') && ip.endsWith(']') ? ip.slice(1, -1) : ip;
  const version = isIP(clean);

  if (version === 4) {
    const parts = clean.split('.').map(Number);
    if (parts.length !== 4 || parts.some(p => isNaN(p) || p < 0 || p > 255)) {
      return true; // Не парсится — отклоняем
    }
    const [a, b, c] = parts;

    return (
      a === 0 || // 0.0.0.0/8 — "this" network
      a === 10 || // 10.0.0.0/8 — Private
      a === 127 || // 127.0.0.0/8 — Loopback
      (a === 100 && b >= 64 && b <= 127) || // 100.64.0.0/10 — Shared Address Space (RFC 6598)
      (a === 169 && b === 254) || // 169.254.0.0/16 — Link-local
      (a === 172 && b >= 16 && b <= 31) || // 172.16.0.0/12 — Private
      (a === 192 && b === 0 && c === 0) || // 192.0.0.0/24 — IETF Protocol
      (a === 192 && b === 0 && c === 2) || // 192.0.2.0/24 — TEST-NET-1
      (a === 192 && b === 168) || // 192.168.0.0/16 — Private
      (a === 198 && b >= 18 && b <= 19) || // 198.18.0.0/15 — Benchmarking
      (a === 198 && b === 51 && c === 100) || // 198.51.100.0/24 — TEST-NET-2
      (a === 203 && b === 0 && c === 113) || // 203.0.113.0/24 — TEST-NET-3
      a >= 224 // 224.0.0.0/4 Multicast, 240.0.0.0/4 Reserved
    );
  }

  if (version === 6) {
    const lower = clean.toLowerCase();

    return (
      lower === '::' || // Unspecified
      lower === '::1' || // Loopback
      lower.startsWith('::ffff:') || // IPv4-mapped IPv6
      lower.startsWith('::ffff:0:') || // IPv4-translated IPv6
      lower.startsWith('64:ff9b:') || // IPv4/IPv6 translation (RFC 6052)
      lower.startsWith('100::') || // Discard prefix (RFC 6666)
      lower.startsWith('2001:db8:') || // Documentation (RFC 3849)
      lower.startsWith('2001:0db8:') ||
      lower.startsWith('fc') || // fc00::/7 — Unique local
      lower.startsWith('fd') ||
      /^fe[89ab]/i.test(lower) // fe80::/10 — Link-local
    );
  }

  return false;
}

type ValidateResult = { ok: true } | { ok: false; code: TServerKey };

/**
 * Валидирует URL для webhook-запросов.
 * Блокирует SSRF: приватные IP, loopback, нестандартные схемы.
 */
export function validateWebhookUrl(rawUrl: string): ValidateResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, code: 'error.url.invalid' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, code: 'error.url.protocol' };
  }

  const hostname = parsed.hostname.toLowerCase();

  // Явные имена
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
    return { ok: false, code: 'error.url.forbidden' };
  }

  // Если hostname — IP-адрес (v4 или v6 со скобками)
  const bareHost =
    hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;

  if (isIP(bareHost) !== 0) {
    if (isPrivateOrReservedIP(hostname)) {
      return { ok: false, code: 'error.url.forbidden' };
    }
  }

  return { ok: true };
}
