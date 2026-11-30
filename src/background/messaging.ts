import { autoFillService } from '../shared/services/autoFillService';
import { recentRepo } from '../shared/db/repositories/recentRepo';
import { cryptoService } from '../shared/services/cryptoService';
import { cryptoSession } from '../shared/crypto/session';
import type { Message, MessageResponse } from '../shared/types/messages';
import { tryAutoFillTab } from './tabMonitor';
import { ensureCryptoKeyRestored, persistCryptoKey } from './cryptoPersistence';

export function setupMessaging() {
  chrome.runtime.onMessage.addListener((msg: Message, sender, sendResponse) => {
    handleMessage(msg, sender)
      .then((data) => sendResponse({ data } satisfies MessageResponse))
      .catch((err: Error) => sendResponse({ error: err.message } satisfies MessageResponse));
    return true;
  });
}

async function handleMessage(msg: Message, _sender: chrome.runtime.MessageSender): Promise<unknown> {
  // Service Worker 可能刚从空闲中被唤醒，先恢复主密码密钥再处理请求
  await ensureCryptoKeyRestored();

  switch (msg.type) {
    case 'GET_MATCHING_ACCOUNTS': {
      const { systems, accounts } = await autoFillService.findCandidatesForUrl(msg.url);
      const locked = await cryptoService.isEnabled() && !cryptoService.isUnlocked();
      return {
        accounts,
        matched: systems.length > 0,
        locked,
        systemNames: systems.map(system => system.name),
      };
    }
    case 'GET_SYSTEM_FOR_URL':
      return { system: await autoFillService.findSystemByUrl(msg.url) };
    case 'RECORD_ACCESS':
      await recentRepo.touch(msg.entityType, msg.entityId, msg.role);
      return { ok: true };
    case 'PAGE_HAS_LOGIN_FORM': {
      // Content script detected a login form - trigger auto-fill if not already done
      const tabId = _sender.tab?.id;
      const tabUrl = _sender.url ?? _sender.tab?.url;
      const frameId = _sender.frameId ?? 0;
      if (tabId && tabUrl) {
        // 与 tabMonitor 共用统一的去重/URL 校验/重试逻辑；iframe 内登录表单定向回填
        await tryAutoFillTab(tabId, tabUrl, frameId);
      }
      return { ok: true };
    }
    case 'OPEN_DASHBOARD': {
      const hash = msg.hash && /^#\/[a-z0-9/?=&_-]*$/i.test(msg.hash) ? msg.hash : '';
      await chrome.tabs.create({ url: `${chrome.runtime.getURL('dashboard.html')}${hash}` });
      return { ok: true };
    }
    case 'CRYPTO_KEY_SYNC':
      await cryptoService.setKeyFromBackground(msg.keyBytes);
      await persistCryptoKey(msg.keyBytes);
      chrome.alarms.create('crypto-lock', { delayInMinutes: 5 });
      return { ok: true };
    case 'CRYPTO_ACTIVITY':
      chrome.alarms.clear('crypto-lock', () => {
        chrome.alarms.create('crypto-lock', { delayInMinutes: 5 });
      });
      return { ok: true };
    case 'LOCK_CRYPTO':
      cryptoSession.lock();
      await chrome.storage.session.remove('cryptoKey');
      chrome.alarms.clear('crypto-lock');
      return { ok: true };
    default:
      return { error: 'Unknown message type' };
  }
}

export async function triggerAutoFillFromCommand(tab: chrome.tabs.Tab) {
  if (tab.id === undefined) return;
  try {
    // 广播给所有 frame：每个 frame 用自己的 URL 解析账号，跨域 iframe 不会被顶层账号误填
    await chrome.tabs.sendMessage(tab.id, { type: 'TRIGGER_FILL' });
  } catch {
    // 页面尚未注入 content script（如 chrome:// 页面）时忽略
  }
}

// Alarm handler for auto-lock
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'crypto-lock') {
    await ensureCryptoKeyRestored();
    cryptoSession.lock();
    await chrome.storage.session.remove('cryptoKey');
  }
});
