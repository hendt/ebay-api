import {generateKeyPairSync} from 'node:crypto';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {generateContentDigestValue, generateSignature} from '../../src/api/digitalSignature.js';
import {generateContentDigestValueAsync, generateSignatureAsync} from '../../src/api/digitalSignatureAsync.js';
import Traditional from '../../src/api/traditional/index.js';
import type {IEBayApiRequest} from '../../src/request.js';

const ed25519Key = `
-----BEGIN PRIVATE KEY-----
MC4CAQAwBQYDK2VwBCIEIJ+DYvh6SEqVTm50DFtMDoQikTmiCqirVv9mWG9qfSnF
-----END PRIVATE KEY-----`;

const rsaKey = generateKeyPairSync('rsa', {modulusLength: 2048}).privateKey
  .export({type: 'pkcs8', format: 'pem'}).toString();

const components = {method: 'POST', authority: 'localhost:8080', path: '/test'};
const payload = '{"hello": "world"}';
const headers = {
  'content-digest': 'sha-256=:X48E9qOokqqrvdts8nOJRJN3OWDUoyWxBf7kbu9DBPE=:',
  'x-ebay-signature-key': 'jwe'
};

const bareBase64 = (pem: string) => pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');

describe('Digital Signature (async, Web Crypto)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('generates the same sha-256 content digest as the sync helper', async () => {
    const digest = await generateContentDigestValueAsync(payload);
    expect(digest).toBe('sha-256=:X48E9qOokqqrvdts8nOJRJN3OWDUoyWxBf7kbu9DBPE=:');
  });

  it('generates the same sha-512 content digest for object and unicode payloads', async () => {
    const objectPayload = {title: 'Müller – ünïcode ✓', price: 9.99};
    expect(await generateContentDigestValueAsync(objectPayload, 'sha512'))
      .toBe(generateContentDigestValue(objectPayload, 'sha512'));
  });

  it('generates the known Ed25519 signature', async () => {
    const signature = await generateSignatureAsync({
      'content-digest': headers['content-digest'],
      'x-ebay-signature-key': 'eyJhbGciOiJBMjU2R0NNS1ciLCJlbmMiOiJBMjU2R0NNIiwiemlwIjoiREVGIiwiaXYiOiJvSzFwdXJNVHQtci14VUwzIiwidGFnIjoiTjB4WjI4ZklZckFmYkd5UWFrTnpjZyJ9.AYdKU7ObIc7Z764OrlKpwUViK8Rphxl0xMP9v2_o9mI.1DbZiSQNRK6pLeIw.Yzp3IDV8RM_h_lMAnwGpMA4DXbaDdmqAh-65kO9xyDgzHD6s0kY3p-yO6oPR9kEcAbjGXIULeQKWVYzbfHKwXTY09Npj_mNuO5yxgZtWnL55uIgP2HL1So2dKkZRK0eyPa6DEXJT71lPtwZtpIGyq9R5h6s3kGMbqA.m4t_MX4VnlXJGx1X_zZ-KQ'
    }, ed25519Key, components, payload, 1663459378);
    expect(signature).toBe('sig1=:gkk7dqudw21DFHDVBoRUWe/F6/2hTEmWRFDBxiN6COD4PjozXziiDFML1nFHu+0UcMXC/niltxzABjnugu4DCA==:');
  });

  it('generates the same RSA signature as the sync helper', async () => {
    const expected = generateSignature(headers, rsaKey, components, payload, 1663459378);
    expect(await generateSignatureAsync(headers, rsaKey, components, payload, 1663459378)).toBe(expected);
  });

  it('accepts keys without PEM markers', async () => {
    for (const key of [ed25519Key, rsaKey]) {
      expect(await generateSignatureAsync(headers, bareBase64(key), components, payload, 1))
        .toBe(generateSignature(headers, key, components, payload, 1));
    }
  });

  it('rejects an invalid private key', async () => {
    await expect(generateSignatureAsync(headers, 'not base64 !!', components, payload, 1))
      .rejects.toThrowError('Invalid private key');
    await expect(generateSignatureAsync(headers, btoa('not a key'), components, payload, 1))
      .rejects.toThrowError('Unsupported private key');
  });

  it('rejects when a header is missing from the signature base', async () => {
    await expect(generateSignatureAsync({}, ed25519Key, components, payload, 1))
      .rejects.toThrowError('Header content-digest not included in message');
  });

  it('sync helpers throw a clear error when node:crypto is not available', () => {
    vi.spyOn(process, 'getBuiltinModule').mockReturnValue(undefined as any);
    expect(() => generateContentDigestValue(payload)).toThrowError('Synchronous digital signature requires node:crypto');
    expect(() => generateSignature(headers, ed25519Key, components, payload, 1))
      .toThrowError('Synchronous digital signature requires node:crypto');
  });

  describe('Api.getDigitalSignatureHeadersAsync', () => {
    const req: IEBayApiRequest<any> = {
      get: vi.fn(), delete: vi.fn(), put: vi.fn(), patch: vi.fn(), post: vi.fn(), postForm: vi.fn(), instance: vi.fn()
    };

    it('returns no headers without a signature config', async () => {
      const api = new Traditional({appId: 'a', certId: 'c', sandbox: false}, req);
      expect(await api.getDigitalSignatureHeadersAsync(components, payload)).toEqual({});
    });

    it('returns the same headers as getDigitalSignatureHeaders', async () => {
      vi.useFakeTimers({now: 1663459378000});
      for (const privateKey of [ed25519Key, rsaKey]) {
        for (const body of [payload, null]) {
          const api = new Traditional({
            appId: 'a', certId: 'c', sandbox: false,
            signature: {jwe: 'jwe', privateKey, cipher: 'sha512'}
          }, req);
          const asyncHeaders = await api.getDigitalSignatureHeadersAsync(components, body);
          expect(asyncHeaders).toEqual(api.getDigitalSignatureHeaders(components, body));
          expect(asyncHeaders).toHaveProperty('signature');
        }
      }
    });
  });

  describe('signed Traditional request', () => {
    it('uses the sync headers when node:crypto is available', async () => {
      const post = vi.fn().mockResolvedValue({data: '<GetAccountResponse></GetAccountResponse>'});
      const req: IEBayApiRequest<any> = {
        get: vi.fn(), delete: vi.fn(), put: vi.fn(), patch: vi.fn(), post, postForm: vi.fn(), instance: vi.fn()
      };
      const api = new Traditional({
        appId: 'a', certId: 'c', devId: 'd', authToken: 'token', sandbox: true, siteId: 0,
        signature: {jwe: 'jwe', privateKey: ed25519Key}
      }, req);
      const asyncHeaders = vi.spyOn(api, 'getDigitalSignatureHeadersAsync');

      await api.createTradingApi().GetAccount({}, {raw: true, useIaf: false, sign: true});

      expect(asyncHeaders).not.toHaveBeenCalled();
      expect(post.mock.calls[0][2].headers.signature).toMatch(/^sig1=:.+:$/);
    });

    it('adds Web Crypto signature headers when node:crypto is not available', async () => {
      const post = vi.fn().mockResolvedValue({data: '<GetAccountResponse></GetAccountResponse>'});
      const req: IEBayApiRequest<any> = {
        get: vi.fn(), delete: vi.fn(), put: vi.fn(), patch: vi.fn(), post, postForm: vi.fn(), instance: vi.fn()
      };
      const api = new Traditional({
        appId: 'a', certId: 'c', devId: 'd', authToken: 'token', sandbox: true, siteId: 0,
        signature: {jwe: 'jwe', privateKey: ed25519Key}
      }, req);

      const asyncHeaders = vi.spyOn(api, 'getDigitalSignatureHeadersAsync');
      const getBuiltinModule = vi.spyOn(process, 'getBuiltinModule').mockReturnValue(undefined as any);

      await api.createTradingApi().GetAccount({}, {raw: true, useIaf: false, sign: true});
      getBuiltinModule.mockRestore();

      expect(asyncHeaders).toHaveBeenCalledOnce();

      const sentHeaders = post.mock.calls[0][2].headers;
      expect(sentHeaders['x-ebay-signature-key']).toBe('jwe');
      expect(sentHeaders['content-digest']).toBe(generateContentDigestValue(post.mock.calls[0][1]));
      expect(sentHeaders.signature).toMatch(/^sig1=:.+:$/);
    });
  });
});
