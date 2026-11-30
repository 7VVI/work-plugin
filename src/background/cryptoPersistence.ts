import { cryptoService } from '../shared/services/cryptoService';

const SESSION_KEY = 'cryptoKey';

let restorePromise: Promise<void> | null = null;

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): ArrayBuffer {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

async function restoreKey(): Promise<void> {
  try {
    const stored = await chrome.storage.session.get(SESSION_KEY);
    const encoded = stored?.[SESSION_KEY];
    if (typeof encoded !== 'string' || !encoded) return;
    await cryptoService.setKeyFromBackground(fromBase64(encoded));
  } catch (error) {
    console.warn('[Dock] 恢复加密密钥失败（需要重新解锁主密码）', error);
  }
}

/**
 * MV3 Service Worker 空闲后会被回收，内存里的 CryptoKey 随之丢失。
 * 解锁时把原始密钥写入 chrome.storage.session（仅扩展进程可读，浏览器关闭即清空），
 * Worker 重启后再恢复，避免“主密码已解锁却无法自动填充”。
 */
export function ensureCryptoKeyRestored(): Promise<void> {
  if (!restorePromise) restorePromise = restoreKey();
  return restorePromise;
}

export async function persistCryptoKey(keyBytes: ArrayBuffer): Promise<void> {
  try {
    await chrome.storage.session.set({ [SESSION_KEY]: toBase64(keyBytes) });
  } catch (error) {
    console.warn('[Dock] 保存加密密钥到 session storage 失败', error);
  }
}
