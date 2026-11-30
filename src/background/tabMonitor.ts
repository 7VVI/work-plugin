import { autoFillService } from '../shared/services/autoFillService';
import { updateBadgeForTab } from './iconBadge';
import { toAutoFillPayload } from './autoFill';
import { ensureCryptoKeyRestored } from './cryptoPersistence';
import type { AutoFillPayload, AutoFillResponse } from '../shared/types/messages';

// 正在处理中的填充任务，防止 tabMonitor 与 PAGE_HAS_LOGIN_FORM 两条路径并发重复触发。
const inFlightAutoFills = new Set<string>();

interface SendResult {
  filled: boolean;
  pickerShown: boolean;
}

export function setupTabMonitor() {
  chrome.tabs.onUpdated.addListener(async (_tabId, changeInfo, tab) => {
    if (changeInfo.status !== 'complete' || !tab.url) return;
    await checkTab(tab, true);
  });

  chrome.tabs.onActivated.addListener(async (activeInfo) => {
    try {
      const tab = await chrome.tabs.get(activeInfo.tabId);
      if (tab.url) await checkTab(tab, false);
    } catch {
      // 标签页已在读取前关闭（No tab with id），忽略
    }
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    for (const key of inFlightAutoFills) {
      if (key.startsWith(`${tabId}:`)) inFlightAutoFills.delete(key);
    }
  });
}

async function checkTab(tab: chrome.tabs.Tab, tryAutoFill: boolean) {
  try {
    await ensureCryptoKeyRestored();
    // findSystemByUrl 只查系统表，主密码锁定时仍能显示收藏徽标；
    // resolveForUrl 用于统计可用账号，多系统并列匹配时也能提示“有账号可填”。
    const system = await autoFillService.findSystemByUrl(tab.url!);
    const resolution = await autoFillService.resolveForUrl(tab.url!);
    const accountCount = resolution.picker.length || (resolution.autoFill ? 1 : 0);
    const matched = !!system || accountCount > 0;
    const label = system
      ? `已收藏: ${system.name}`
      : accountCount > 0
        ? `${accountCount} 个账号可用`
        : undefined;

    await updateBadgeForTab(tab, matched, label);
    if (matched && tryAutoFill && tab.id !== undefined) {
      await tryAutoFillTab(tab.id, tab.url!);
    }
  } catch {
    await updateBadgeForTab(tab, false);
  }
}

/**
 * 统一的自动填充入口：tabMonitor 的页面加载事件和 content script 的
 * PAGE_HAS_LOGIN_FORM 消息都汇聚到这里。
 * - 同一 (tabId, frameId, url) 的并发触发由 inFlightAutoFills 合并；
 * - 顶层 frame 发送前校验标签页 URL；iframe 由 payload.targetUrl 在内容脚本侧校验；
 * - 是否覆盖已有输入由内容脚本判断（只填空白表单），因此页面刷新后仍可再次自动填充。
 */
export async function tryAutoFillTab(tabId: number, url: string, frameId = 0): Promise<void> {
  const key = `${tabId}:${frameId}:${url}`;
  if (inFlightAutoFills.has(key)) return;
  inFlightAutoFills.add(key);

  try {
    const payload = toAutoFillPayload(await autoFillService.resolveForUrl(url), url);
    if (!payload) {
      console.info('[Dock] 自动填充跳过：没有匹配的账号', url);
      return;
    }

    await sendAutoFillWithRetry(tabId, url, payload, 3, 600, frameId);
  } finally {
    inFlightAutoFills.delete(key);
  }
}

/**
 * 发送 AUTO_FILL 消息并等待内容脚本确认。
 * 内容脚本未就绪（未注入）或页面表单尚未渲染时重试。
 */
async function sendAutoFillWithRetry(
  tabId: number,
  url: string,
  payload: AutoFillPayload,
  maxRetries: number,
  intervalMs: number,
  frameId: number,
): Promise<SendResult> {
  let attempts = 0;

  async function trySend(): Promise<SendResult> {
    // 发送前确认标签页仍可用；顶层 frame 还需确认标签页没有导航走。
    // 子 frame 的 URL 无法通过 tabs.get 读取，改由 payload.targetUrl 在内容脚本侧校验。
    if (!(await tabStillUsable(tabId, url, frameId))) return { filled: false, pickerShown: false };

    attempts++;
    try {
      const response = await chrome.tabs.sendMessage(
        tabId,
        { type: 'AUTO_FILL', payload },
        { frameId },
      ) as AutoFillResponse | undefined;
      if (response?.filled === true) {
        return { filled: true, pickerShown: !!response.pickerShown };
      }
      if (response?.pickerShown === true) {
        return { filled: false, pickerShown: true };
      }
      if (attempts < maxRetries) {
        await new Promise(resolve => setTimeout(resolve, intervalMs));
        return trySend();
      }
      return { filled: false, pickerShown: false };
    } catch {
      if (attempts < maxRetries) {
        await new Promise(resolve => setTimeout(resolve, intervalMs));
        return trySend();
      }
      return { filled: false, pickerShown: false };
    }
  }

  // 初始延迟，等待内容脚本注入完成
  await new Promise(resolve => setTimeout(resolve, 300));
  return trySend();
}

async function tabStillUsable(tabId: number, url: string, frameId: number): Promise<boolean> {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab.url) return false;
    if (frameId !== 0) return true;
    return tab.url === url;
  } catch {
    return false; // 标签页已关闭
  }
}
