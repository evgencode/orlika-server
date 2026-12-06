import crypto from 'node:crypto';

/**
 * Хелпер для сборки заголовков и генерации подписи на Node.js
 */
export function buildBackendWebhookHeaders(body: string, token: string): Record<string, string> {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const payloadToSign = `${timestamp}.${body}`;

  // Создаем HMAC SHA-256 подпись (идентично Web Crypto API на фронтенде)
  const signatureHex = crypto.createHmac('sha256', token).update(payloadToSign).digest('hex');

  const signature = `sha256=${signatureHex}`;

  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    'X-Orlika-Timestamp': timestamp,
    'X-Orlika-Signature': signature,
  };
}
