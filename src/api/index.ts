import Auth from '../auth/index.js';
import {IEBayApiRequest} from '../request.js';
import {AppConfig} from '../types/index.js';
import Base from './base.js';
import {
  generateContentDigestValue,
  generateSignature,
  generateSignatureInput,
  getUnixTimestamp,
  isNodeCryptoAvailable,
  SignatureComponents
} from './digitalSignature.js';
import {generateContentDigestValueAsync, generateSignatureAsync} from './digitalSignatureAsync.js';

/**
 * Superclass with Auth container.
 */
export default abstract class Api extends Base {
  public readonly auth: Auth;

  constructor(
    config: AppConfig,
    req?: IEBayApiRequest,
    auth?: Auth
  ) {
    super(config, req);
    this.auth = auth || new Auth(this.config, this.req);
  }

  getDigitalSignatureHeaders(signatureComponents: SignatureComponents, payload: any) {
    if (!this.config.signature) {
      return {};
    }

    const timestamp = getUnixTimestamp()

    const digitalSignatureHeaders = {
      'x-ebay-enforce-signature': true, // enable digital signature validation
      'x-ebay-signature-key': this.config.signature.jwe, // always contains JWE
      ...payload ? {
        'content-digest': generateContentDigestValue(payload, this.config.signature.cipher ?? 'sha256')
      } : {},
      'signature-input': generateSignatureInput(payload, timestamp)
    };

    return {
      ...digitalSignatureHeaders,
      'signature': generateSignature(digitalSignatureHeaders, this.config.signature.privateKey, signatureComponents, payload, timestamp)
    };
  }

  /**
   * Signature headers for a signed request. Uses getDigitalSignatureHeaders (node:crypto) when
   * node:crypto is available or when that method is overridden, so behaviour in Node.js is unchanged.
   * Otherwise (browsers, Cloudflare Workers without nodejs_compat) uses getDigitalSignatureHeadersAsync.
   */
  async resolveDigitalSignatureHeaders(signatureComponents: SignatureComponents, payload: any) {
    const overridden = this.getDigitalSignatureHeaders !== Api.prototype.getDigitalSignatureHeaders;
    return overridden || isNodeCryptoAvailable()
      ? this.getDigitalSignatureHeaders(signatureComponents, payload)
      : this.getDigitalSignatureHeadersAsync(signatureComponents, payload);
  }

  /**
   * Same as getDigitalSignatureHeaders, but uses Web Crypto, so it also runs in browsers and
   * Cloudflare Workers.
   */
  async getDigitalSignatureHeadersAsync(signatureComponents: SignatureComponents, payload: any) {
    if (!this.config.signature) {
      return {};
    }

    const {jwe, privateKey, cipher} = this.config.signature;
    const timestamp = getUnixTimestamp();

    const digitalSignatureHeaders = {
      'x-ebay-enforce-signature': true, // enable digital signature validation
      'x-ebay-signature-key': jwe, // always contains JWE
      ...payload ? {
        'content-digest': await generateContentDigestValueAsync(payload, cipher ?? 'sha256')
      } : {},
      'signature-input': generateSignatureInput(payload, timestamp)
    };

    return {
      ...digitalSignatureHeaders,
      'signature': await generateSignatureAsync(digitalSignatureHeaders, privateKey, signatureComponents, payload, timestamp)
    };
  }
}
