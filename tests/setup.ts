import 'fake-indexeddb/auto';
import './mocks/chrome';
import { webcrypto } from 'node:crypto';
import { Buffer } from 'node:buffer';

/**
 * jsdom 的 Blob/atob 会产生另一个 realm 的 ArrayBuffer/TypedArray，
 * Node 20 的 WebCrypto 对跨 realm 输入校验更严格（ERR_INVALID_ARG_TYPE）。
 * 测试里统一复制成 Node Buffer 再交给 WebCrypto。
 */
function toNodeSource(data: ArrayBuffer | ArrayBufferView): Buffer {
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  return Buffer.from(data);
}

function normalizeAesParams(algorithm: AesGcmParams): AesGcmParams {
  return {
    ...algorithm,
    iv: toNodeSource(algorithm.iv),
    ...(algorithm.additionalData ? { additionalData: toNodeSource(algorithm.additionalData) } : {}),
  };
}

function wrapSubtle(subtle: SubtleCrypto): SubtleCrypto {
  return {
    digest: (algorithm, data) => subtle.digest(algorithm, toNodeSource(data)),
    importKey: (format, keyData, algorithm, extractable, keyUsages) => {
      const source = typeof keyData === 'object' && keyData !== null && !ArrayBuffer.isView(keyData)
        && !(keyData instanceof ArrayBuffer)
        ? keyData
        : toNodeSource(keyData as ArrayBuffer | ArrayBufferView);
      return subtle.importKey(format, source as BufferSource, algorithm, extractable, keyUsages);
    },
    deriveKey: (algorithm, baseKey, derivedKeyType, extractable, keyUsages) =>
      subtle.deriveKey(
        { ...(algorithm as Pbkdf2Params), salt: toNodeSource((algorithm as Pbkdf2Params).salt) },
        baseKey,
        derivedKeyType,
        extractable,
        keyUsages,
      ),
    deriveBits: (algorithm, baseKey, length) =>
      subtle.deriveBits(
        { ...(algorithm as Pbkdf2Params), salt: toNodeSource((algorithm as Pbkdf2Params).salt) },
        baseKey,
        length,
      ),
    encrypt: (algorithm, key, data) => subtle.encrypt(normalizeAesParams(algorithm as AesGcmParams), key, toNodeSource(data)),
    decrypt: (algorithm, key, data) => subtle.decrypt(normalizeAesParams(algorithm as AesGcmParams), key, toNodeSource(data)),
    exportKey: subtle.exportKey.bind(subtle),
    generateKey: subtle.generateKey.bind(subtle),
    sign: subtle.sign.bind(subtle),
    verify: subtle.verify.bind(subtle),
    wrapKey: subtle.wrapKey.bind(subtle),
    unwrapKey: subtle.unwrapKey.bind(subtle),
  } as SubtleCrypto;
}

// jsdom 环境没有可用的 crypto.subtle；即使 Node 20+ 暴露了 globalThis.crypto.subtle，
// 它也要求同 realm 的 BufferSource。统一替换成 Node WebCrypto，并在调用前复制参数。
Object.defineProperty(globalThis, 'crypto', {
  value: {
    subtle: wrapSubtle(webcrypto.subtle),
    getRandomValues: webcrypto.getRandomValues.bind(webcrypto),
    randomUUID: webcrypto.randomUUID.bind(webcrypto),
  },
  configurable: true,
  writable: true,
});

// Stub BroadcastChannel to avoid Node.js Event type validation errors.
// Dexie uses BroadcastChannel for cross-tab sync, which isn't needed in tests.
// Node's BroadcastChannel.dispatchEvent rejects MessageEvent instances
// (ERR_INVALID_ARG_TYPE), causing unhandled errors that fail the test run.
class StubBroadcastChannel {
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onmessageerror: ((ev: MessageEvent) => void) | null = null;
  readonly name: string;
  constructor(name: string) {
    this.name = name;
  }
  postMessage(): void {
    // no-op: cross-tab sync not needed in tests
  }
  close(): void {
    // no-op
  }
  addEventListener(): void {
    // no-op
  }
  removeEventListener(): void {
    // no-op
  }
  dispatchEvent(): boolean {
    return true;
  }
}

(globalThis as unknown as { BroadcastChannel: typeof StubBroadcastChannel }).BroadcastChannel =
  StubBroadcastChannel;
