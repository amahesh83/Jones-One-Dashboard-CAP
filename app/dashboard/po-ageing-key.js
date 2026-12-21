// The PO ageing group key carried in `?slice=ageGroup=<key>`.
// Pure functions only: no imports, no React and no browser globals, so the
// screen, the server service and Node tests share one allow-listed encoding.
//
// A key names one published commitment-ageing group, never a document or PO
// line. It is canonical JSON in this fixed field order, encoded as base64url,
// so it stays inside [A-Za-z0-9_-] and cannot carry a URL query delimiter.

export const GROUP_MEASURE = 'commitment-ageing';
export const GROUP_KEY_MAX_LENGTH = 512;
export const GROUP_KEY_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;

const FIELDS = Object.freeze([
  'measure',
  'company_code',
  'basis',
  'currency',
  'category',
  'bucket',
  'version',
]);

const COMPANY_PATTERN = /^[A-Za-z0-9]{1,4}$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const CATEGORY_PATTERN = /^[A-Za-z0-9_]{1,24}$/;
const BUCKET_PATTERN = /^(?:[A-Za-z0-9]{1,8}|\d{1,4}-\d{1,4}|\d{1,4}\+)$/;

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function encodeAsciiBase64Url(text) {
  let out = '';
  for (let i = 0; i < text.length; i += 3) {
    const a = text.charCodeAt(i) & 0x7f;
    const hasB = i + 1 < text.length;
    const hasC = i + 2 < text.length;
    const b = hasB ? text.charCodeAt(i + 1) & 0x7f : 0;
    const c = hasC ? text.charCodeAt(i + 2) & 0x7f : 0;
    out += ALPHABET[a >> 2];
    out += ALPHABET[((a & 3) << 4) | (b >> 4)];
    if (hasB) out += ALPHABET[((b & 15) << 2) | (c >> 6)];
    if (hasC) out += ALPHABET[c & 63];
  }
  return out;
}

function decodeAsciiBase64Url(text) {
  if (typeof text !== 'string' || !GROUP_KEY_PATTERN.test(text)) return null;
  if (text.length % 4 === 1) return null;
  const bytes = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < text.length; i += 1) {
    const value = ALPHABET.indexOf(text[i]);
    if (value < 0) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
      buffer &= (1 << bits) - 1;
    }
  }
  // Canonical encoding: any leftover bits must be zero.
  if (bits > 0 && (buffer & ((1 << bits) - 1)) !== 0) return null;
  let out = '';
  for (const byte of bytes) {
    // All allow-listed field values are ASCII; anything else is rejected.
    if (byte > 0x7f) return null;
    out += String.fromCharCode(byte);
  }
  return out;
}

// Returns a fresh object with exactly the allow-listed fields, or null.
export function validateGroupKey(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;
  const keys = Object.keys(value);
  if (keys.length !== FIELDS.length) return null;
  for (const field of FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(value, field)) return null;
  }
  const { measure, company_code, basis, currency, category, bucket, version } = value;
  if (measure !== GROUP_MEASURE) return null;
  if (typeof company_code !== 'string' || !COMPANY_PATTERN.test(company_code)) return null;
  if (basis !== 'DOCUMENT' && basis !== 'LOCAL') return null;
  if (typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency)) return null;
  if (typeof category !== 'string' || !CATEGORY_PATTERN.test(category)) return null;
  if (typeof bucket !== 'string' || !BUCKET_PATTERN.test(bucket)) return null;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) return null;
  return { measure, company_code, basis, currency, category, bucket, version };
}

export function encodeGroupKey(value) {
  const valid = validateGroupKey(value);
  if (!valid) return null;
  const key = encodeAsciiBase64Url(JSON.stringify(valid));
  return GROUP_KEY_PATTERN.test(key) && key.length <= GROUP_KEY_MAX_LENGTH ? key : null;
}

export function decodeGroupKey(text) {
  if (typeof text !== 'string' || text.length === 0 || text.length > GROUP_KEY_MAX_LENGTH) return null;
  if (!GROUP_KEY_PATTERN.test(text)) return null;
  const json = decodeAsciiBase64Url(text);
  if (json === null) return null;
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  return validateGroupKey(parsed);
}
