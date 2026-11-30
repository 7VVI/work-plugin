import { describe, it, expect, beforeEach, vi } from 'vitest';

type SessionStore = { _store: Record<string, unknown> };

function bytes(length = 32): Uint8Array {
  return Uint8Array.from({ length }, (_, index) => index + 1);
}

function sessionStore(): SessionStore {
  return chrome.storage.session as unknown as SessionStore;
}

describe('cryptoPersistence', () => {
  beforeEach(() => {
    vi.resetModules();
    sessionStore()._store = {};
  });

  it('persists the raw key as a base64 string in session storage', async () => {
    const { persistCryptoKey } = await import('../../../src/background/cryptoPersistence');

    await persistCryptoKey(bytes().buffer);

    const stored = await chrome.storage.session.get('cryptoKey');
    expect(typeof stored.cryptoKey).toBe('string');
    expect(stored.cryptoKey).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
  });

  it('restores the key after a service worker restart', async () => {
    const firstModule = await import('../../../src/background/cryptoPersistence');
    await firstModule.persistCryptoKey(bytes().buffer);

    // 模拟 Service Worker 重启：清空模块内存状态，再从 session storage 恢复
    vi.resetModules();
    const { ensureCryptoKeyRestored } = await import('../../../src/background/cryptoPersistence');
    const { cryptoSession } = await import('../../../src/shared/crypto/session');

    expect(cryptoSession.isUnlocked()).toBe(false);
    await ensureCryptoKeyRestored();
    expect(cryptoSession.isUnlocked()).toBe(true);

    cryptoSession.lock();
  });

  it('leaves the session locked when no key was stored', async () => {
    const { ensureCryptoKeyRestored } = await import('../../../src/background/cryptoPersistence');
    const { cryptoSession } = await import('../../../src/shared/crypto/session');

    await ensureCryptoKeyRestored();
    expect(cryptoSession.isUnlocked()).toBe(false);
  });
});
