import {EBayError} from '../errors/index.js';
import {Cipher} from '../types/index.js';
import {
  beginPrivateKey,
  endPrivateKey,
  generateBaseString,
  getUnixTimestamp,
  SignatureComponents
} from './digitalSignature.js';

// Web Crypto variants of the digital signature helpers. They need no Node.js built-ins and run in
// Node.js, browsers and Cloudflare Workers. They produce the same values as the sync helpers.

// eBay issues Ed25519 or RSA keys; RSASSA-PKCS1-v1_5 with SHA-256 matches node:crypto's default for RSA.
const signatureAlgorithms = [
  {name: 'Ed25519'},
  {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'}
] as const;

const getSubtle = (): SubtleCrypto => {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new EBayError('Web Crypto (crypto.subtle) is not available in this runtime.');
  }
  return subtle;
};

const toBase64 = (buffer: ArrayBuffer): string => {
  let binary = '';
  for (const byte of new Uint8Array(buffer)) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
};

const pemToDer = (privateKey: string): Uint8Array<ArrayBuffer> => {
  const base64 = privateKey
    .replace(beginPrivateKey, '')
    .replace(endPrivateKey, '')
    .replace(/\s+/g, '');
  try {
    return Uint8Array.from(atob(base64), char => char.charCodeAt(0));
  } catch {
    throw new EBayError('Invalid private key: expected a PKCS#8 key in PEM or base64 format.');
  }
};

const importPrivateKey = async (subtle: SubtleCrypto, der: Uint8Array<ArrayBuffer>) => {
  const errors: string[] = [];
  for (const algorithm of signatureAlgorithms) {
    try {
      return {algorithm, key: await subtle.importKey('pkcs8', der, algorithm, false, ['sign'])};
    } catch (error: any) {
      // not this key type (or not supported by this runtime), try the next algorithm
      errors.push(`${algorithm.name}: ${error?.message ?? error}`);
    }
  }
  throw new EBayError(`Unsupported private key: expected a PKCS#8 Ed25519 or RSA key (${errors.join('; ')}).`);
};

/**
 * Generates the 'Content-Digest' header value for the input payload with Web Crypto.
 *
 * @param {any} payload The request payload.
 * @param {string} cipher The algorithm used to calculate the digest.
 * @returns {Promise<string>} contentDigest The 'Content-Digest' header value.
 */
export const generateContentDigestValueAsync = async (payload: unknown, cipher: Cipher = 'sha256'): Promise<string> => {
  const data = new TextEncoder().encode(typeof payload === 'string' ? payload : JSON.stringify(payload));
  const algo = cipher === 'sha512' ? 'sha-512' : 'sha-256';
  const hash = await getSubtle().digest(algo.toUpperCase(), data);
  return `${algo}=:${toBase64(hash)}:`;
};

/**
 * Generates the 'Signature' header with Web Crypto.
 *
 * @param {any} headers The HTTP headers.
 * @param {string} privateKey The PKCS#8 private key (Ed25519 or RSA), with or without PEM markers.
 * @param {SignatureComponents} signatureComponents The signature components
 * @param {any} payload The payload
 * @param {number} timestamp The timestamp
 * @returns {Promise<string>} the signature header value.
 */
export async function generateSignatureAsync(
  headers: any,
  privateKey: string,
  signatureComponents: SignatureComponents,
  payload: any,
  timestamp = getUnixTimestamp()
): Promise<string> {
  const baseString = generateBaseString(headers, signatureComponents, payload, timestamp);
  const subtle = getSubtle();
  const {algorithm, key} = await importPrivateKey(subtle, pemToDer(privateKey));
  const signature = await subtle.sign(algorithm.name, key, new TextEncoder().encode(baseString));
  return `sig1=:${toBase64(signature)}:`;
}
