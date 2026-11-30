import { detectLoginForm, type LoginForm } from './detector';
import { fillForm, flashFilledIndicator } from './filler';
import { getActiveAccountPicker, showAccountPicker, type AccountPickerStatus } from './accountPicker';
import { hideAutofillTrigger, showAutofillTrigger } from './triggerButton';
import { LAST_PICKED_ACCOUNT_KEY } from './constants';
import type { AccountMatch, AutoFillPayload, AutoFillResponse } from '../shared/types/messages';

const FORM_RETRY_MS = 300;
const AUTO_PICKER_DELAY_MS = 420;
const OBSERVE_WINDOW_MS = 15000;
const URL_CHECK_MS = 1000;

interface CandidateStatus {
  /** 当前网址是否匹配到 Dock 里的系统 */
  matched: boolean;
  /** 主密码已启用但保险库未解锁 */
  locked: boolean;
  systemNames: string[];
}

let candidates: AccountMatch[] = [];
let candidateStatus: CandidateStatus | null = null;
let lastPickedAccountId: string | null = null;
let loadedForUrl = '';
let loadPromise: Promise<void> | null = null;
let lastLoadAt = 0;
let autoPickerShownForUrl = '';
let notifiedForUrl = '';
let userPicked = false;
let lastFocusedField: HTMLInputElement | null = null;
let forms: LoginForm[] = [];
let scanTimer: number | undefined;
let autoPickerTimer: number | undefined;
let observeStopTimer: number | undefined;
let observer: MutationObserver | null = null;
let initialized = false;

/**
 * 初始化页面内的自动填充：
 * - 识别登录表单并拉取当前站点可用的账号；
 * - 输入框获得焦点时显示钥匙按钮 / 账号面板；
 * - 多账号时自动弹出一次选择面板。
 */
export function initAutofill(): void {
  if (initialized) return;
  initialized = true;

  document.addEventListener('focusin', onFocusIn, true);
  document.addEventListener('focusout', onFocusOut, true);
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('popstate', onUrlChanged);
  window.addEventListener('hashchange', onUrlChanged);
  // 顶层页面才轮询 URL 变化，避免广告等大量 iframe 带来无谓开销
  if (window.top === window) window.setInterval(checkUrlChange, URL_CHECK_MS);

  scanPage(true);
}

/** 手动触发（快捷键 / 右键菜单）：每个 frame 自己解析本站账号，避免用顶层账号误填 iframe */
export async function applyManualFill(): Promise<AutoFillResponse> {
  let currentForms = detectLoginForm();
  if (currentForms.length === 0) {
    await delay(FORM_RETRY_MS);
    currentForms = detectLoginForm();
  }
  if (currentForms.length === 0) return { filled: false };
  forms = currentForms;

  if (candidates.length === 0) await ensureCandidates();
  const form = pickForm(forms);

  if (candidates.length === 0) {
    return { filled: false, pickerShown: showStatusFor(form) };
  }

  if (candidates.length === 1) {
    userPicked = true;
    getActiveAccountPicker()?.close();
    await fillForm(form, candidates[0]!.account);
    flashFilledIndicator(candidates[0]!.account.username);
    return { filled: true };
  }

  return { filled: false, pickerShown: showPickerFor(form) };
}

/** background 通过 AUTO_FILL 消息推来的填充指令 */
export async function applyAutoFill(payload: AutoFillPayload): Promise<AutoFillResponse> {
  // 消息可能因为导航排队到新文档；URL 不匹配时不把旧账号填进新页面
  if (payload.targetUrl && !isSameDocument(payload.targetUrl)) return { filled: false };

  let currentForms = detectLoginForm();
  if (currentForms.length === 0) {
    await delay(FORM_RETRY_MS);
    currentForms = detectLoginForm();
  }
  if (currentForms.length === 0) return { filled: false };
  forms = currentForms;

  if (payload.picker && payload.picker.length > 0) {
    if (lastPickedAccountId === null) lastPickedAccountId = await readLastPickedAccountId();
    candidates = sortCandidates(payload.picker, lastPickedAccountId);
  } else if (payload.account && candidates.length === 0) {
    candidates = [payload.account];
  } else if (candidates.length === 0) {
    void ensureCandidates();
  }

  const form = pickForm(forms);
  let filled = false;
  if (payload.account && !userPicked) {
    if (isAlreadyFilled(form, payload.account)) {
      // 两条触发路径（onUpdated / PAGE_HAS_LOGIN_FORM）先后到达时视为已填充，
      // 让 background 停止重试，同时不覆盖用户后来手动修改的内容。
      filled = true;
    } else if (canAutoFill(form, payload.account)) {
      await fillForm(form, payload.account.account);
      filled = true;
      flashFilledIndicator(payload.account.account.username);
    } else if (form.passwordField.value) {
      // 表单里已有密码（用户输入或其他密码管理器填写），视为已处理，不再重试
      filled = true;
    }
  }

  let pickerShown = false;
  const pickerRequested = (payload.picker?.length ?? 0) > 0;
  // background 明确下发 picker 时即使只有 1 个账号也要展示（多个系统并列匹配，
  // 不能替用户猜是哪个项目）；只有一个账号时也展示面板，便于像 Chrome 一样确认/切换。
  if (!userPicked && (pickerRequested || candidates.length > 0 || shouldAutoShowPanel())) {
    if (getActiveAccountPicker()) {
      pickerShown = true;
    } else {
      pickerShown = candidates.length > 0 ? showPickerFor(form) : showStatusFor(form);
      if (pickerShown) autoPickerShownForUrl = location.href;
    }
  }

  return { filled, pickerShown };
}

/** 按“最近使用 → 默认账号 → 创建时间”排序，最近用过的账号置顶（类似 Chrome） */
export function sortCandidates(accounts: AccountMatch[], lastPickedId: string | null): AccountMatch[] {
  return accounts.slice().sort((a, b) => {
    const aRecent = a.account.id === lastPickedId ? 0 : 1;
    const bRecent = b.account.id === lastPickedId ? 0 : 1;
    if (aRecent !== bRecent) return aRecent - bRecent;

    if (a.account.isDefault !== b.account.isDefault) return a.account.isDefault ? -1 : 1;
    return a.account.createdAt - b.account.createdAt || a.account.id.localeCompare(b.account.id);
  });
}

function scanPage(loadAccounts: boolean): void {
  forms = detectLoginForm();
  if (forms.length > 0) {
    stopObserver();
    notifyPageHasLoginForm(forms.length);
    if (loadAccounts && shouldReloadAccounts()) void ensureCandidates();
    return;
  }
  startObserver();
}

/**
 * 通知 background 页面存在登录表单；同一 URL 只通知一次，避免重复触发自动填充。
 * SPA 路由变化后会重新通知（resetForUrl 会清空标记）。
 */
function notifyPageHasLoginForm(count: number): void {
  if (notifiedForUrl === location.href) return;
  notifiedForUrl = location.href;
  try {
    void chrome.runtime.sendMessage({ type: 'PAGE_HAS_LOGIN_FORM', count }).catch(() => {
      // 扩展更新后旧 content script 可能失去上下文，忽略
    });
  } catch {
    // 同上：runtime 已失效时不影响页面
  }
}

function shouldReloadAccounts(): boolean {
  return !loadPromise && (candidates.length === 0 || lastLoadAt === 0 || Date.now() - lastLoadAt > 3000);
}

/** SPA 页面里登录表单可能晚于 content script 渲染，短暂观察 DOM */
function startObserver(): void {
  if (observer) return;
  if (typeof MutationObserver !== 'function' || !document.documentElement) return;

  observer = new MutationObserver(scheduleScan);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  observeStopTimer = window.setTimeout(stopObserver, OBSERVE_WINDOW_MS);
}

function stopObserver(): void {
  observer?.disconnect();
  observer = null;
  if (observeStopTimer !== undefined) {
    window.clearTimeout(observeStopTimer);
    observeStopTimer = undefined;
  }
}

function scheduleScan(): void {
  if (scanTimer !== undefined) window.clearTimeout(scanTimer);
  scanTimer = window.setTimeout(() => {
    scanTimer = undefined;
    scanPage(true);
  }, 120);
}

async function ensureCandidates(): Promise<void> {
  if (loadPromise) return loadPromise;

  const url = location.href;
  loadedForUrl = url;
  loadPromise = (async () => {
    try {
      const [response, storedLastPicked] = await Promise.all([
        chrome.runtime.sendMessage({ type: 'GET_MATCHING_ACCOUNTS', url }) as Promise<
          {
            data?: {
              accounts?: AccountMatch[];
              matched?: boolean;
              locked?: boolean;
              systemNames?: string[];
            };
            error?: string;
          } | undefined
        >,
        readLastPickedAccountId(),
      ]);
      if (location.href !== url) return;

      lastPickedAccountId = storedLastPicked;
      const accounts = response?.data?.accounts ?? [];
      candidates = sortCandidates(accounts, lastPickedAccountId);
      candidateStatus = {
        matched: response?.data?.matched ?? accounts.length > 0,
        locked: response?.data?.locked ?? false,
        systemNames: response?.data?.systemNames ?? [],
      };
      lastLoadAt = Date.now();
      console.info(
        '[Dock] 当前站点候选账号',
        candidates.length,
        candidateStatus.locked ? '（保险库已锁定）' : '',
      );
      syncTriggerForActiveField();
      if (shouldAutoShowPanel()) scheduleAutoPicker();
    } catch (error) {
      console.warn('[Dock] 获取当前站点账号失败', error);
    } finally {
      loadPromise = null;
    }
  })();

  return loadPromise;
}

function shouldAutoShowPanel(): boolean {
  if (candidates.length > 0) return true;
  // 匹配到系统但保险库锁定 / 系统没有账号时主动提示原因；完全没匹配到系统时
  // 只在用户聚焦输入框后提示，避免在无关站点上弹窗。
  return !!candidateStatus?.matched;
}

function scheduleAutoPicker(): void {
  if (autoPickerTimer !== undefined) window.clearTimeout(autoPickerTimer);
  autoPickerTimer = window.setTimeout(() => {
    autoPickerTimer = undefined;
    if (userPicked || !shouldAutoShowPanel()) return;
    if (location.href === autoPickerShownForUrl) return;
    if (document.visibilityState === 'hidden') return;

    const currentForms = detectLoginForm();
    if (currentForms.length === 0) return;
    forms = currentForms;
    const form = pickForm(forms);
    const anchor = lastFocusedField?.isConnected ? lastFocusedField : form.usernameField;
    const shown = candidates.length > 0
      ? showPickerFor(form, anchor)
      : showStatusFor(form, anchor);
    if (shown) {
      autoPickerShownForUrl = location.href;
      showAutofillTrigger({ anchor, onClick: () => togglePicker(anchor) });
    }
  }, AUTO_PICKER_DELAY_MS);
}

function syncTriggerForActiveField(): void {
  if (candidates.length === 0 && !candidateStatus) return;
  const active = document.activeElement;
  if (!(active instanceof HTMLInputElement)) return;
  const form = findFormByField(detectLoginForm(), active);
  if (!form) return;
  lastFocusedField = active;
  showAutofillTrigger({ anchor: active, onClick: () => togglePicker(active) });
}

function showPickerFor(form: LoginForm, anchorOverride?: HTMLElement): boolean {
  if (candidates.length === 0) return false;
  const anchor = anchorOverride ?? form.usernameField;
  if (!anchor.isConnected) return false;

  const existing = getActiveAccountPicker();
  if (existing) {
    if (existing.anchor === anchor) return true;
    existing.close();
  }

  const picker = showAccountPicker({
    accounts: candidates,
    anchor,
    initialAccountId: preferredAccountId(),
    onSelect: (match) => {
      void selectAccount(match, form);
    },
    onClose: () => {
      if (!getActiveAccountPicker()) hideAutofillTrigger();
    },
  });

  return !!picker;
}

function showStatusFor(form: LoginForm, anchorOverride?: HTMLElement): boolean {
  const status = statusPanelFor();
  if (!status) return false;
  const anchor = anchorOverride ?? form.usernameField;
  if (!anchor.isConnected) return false;

  const existing = getActiveAccountPicker();
  if (existing) {
    if (existing.anchor === anchor) return true;
    existing.close();
  }

  const picker = showAccountPicker({
    accounts: [],
    anchor,
    status,
    onSelect: () => {},
    onClose: () => {
      if (!getActiveAccountPicker()) hideAutofillTrigger();
    },
  });
  return !!picker;
}

/** 没有可填账号时，面板里说明原因并提供打开 Dock 的入口 */
function statusPanelFor(): AccountPickerStatus | null {
  const status = candidateStatus;
  if (!status) return null;

  if (status.locked) {
    return {
      title: 'Dock 保险库已锁定',
      description: '需要先解锁主密码，才能读取并自动填充账号密码。',
      actionLabel: '打开 Dock 解锁',
      onAction: () => openDashboard('#/settings'),
    };
  }

  if (!status.matched) {
    return {
      title: '未找到当前站点的账号',
      description: 'Dock 里还没有保存与当前网址匹配的系统。',
      actionLabel: '打开 Dock 添加',
      onAction: () => openDashboard('#/systems'),
    };
  }

  const systemName = status.systemNames[0];
  return {
    title: '该系统还没有保存账号',
    description: systemName ? `已匹配「${systemName}」，但还没有可以填充的账号。` : '已匹配系统，但还没有可以填充的账号。',
    actionLabel: '打开 Dock 添加账号',
    onAction: () => openDashboard('#/systems'),
  };
}

function openDashboard(hash: string): void {
  try {
    void chrome.runtime.sendMessage({ type: 'OPEN_DASHBOARD', hash }).catch(() => {
      // 扩展上下文失效时忽略
    });
  } catch {
    // 同上
  }
}

async function selectAccount(match: AccountMatch, form: LoginForm): Promise<void> {
  userPicked = true;
  await fillForm(form, match.account);
  flashFilledIndicator(match.account.username);
  hideAutofillTrigger();

  lastPickedAccountId = match.account.id;
  candidates = sortCandidates(candidates, lastPickedAccountId);
  void persistLastPickedAccountId(match.account.id);
  void recordAccess(match.systemId);
}

function preferredAccountId(): string | undefined {
  if (lastPickedAccountId && candidates.some(m => m.account.id === lastPickedAccountId)) {
    return lastPickedAccountId;
  }
  return candidates.find(m => m.account.isDefault)?.account.id;
}

function isSameDocument(target: string): boolean {
  try {
    const expected = new URL(target);
    const current = new URL(location.href);
    return expected.origin === current.origin && expected.pathname === current.pathname;
  } catch {
    return false;
  }
}

function isAlreadyFilled(form: LoginForm, match: AccountMatch): boolean {
  return form.usernameField.value === match.account.username
    && form.passwordField.value === match.account.plainPassword;
}

function canAutoFill(form: LoginForm, match: AccountMatch): boolean {
  if (!form.usernameField.isConnected || !form.passwordField.isConnected) return false;
  // 用户/浏览器已经填了密码时不再覆盖，避免把用户输入冲掉
  if (form.passwordField.value) return false;

  const typedUsername = form.usernameField.value.trim();
  if (!typedUsername) return true;
  return typedUsername.toLowerCase() === match.account.username.toLowerCase();
}

function pickForm(list: LoginForm[]): LoginForm {
  const active = document.activeElement;
  if (active instanceof HTMLInputElement) {
    const focused = findFormByField(list, active);
    if (focused) return focused;
  }
  if (lastFocusedField?.isConnected) {
    const lastFocused = findFormByField(list, lastFocusedField);
    if (lastFocused) return lastFocused;
  }
  return list[0]!;
}

function findFormByField(list: LoginForm[], field: HTMLInputElement): LoginForm | null {
  return list.find(form => form.usernameField === field || form.passwordField === field) ?? null;
}

function onFocusIn(event: FocusEvent): void {
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;

  const currentForms = detectLoginForm();
  if (currentForms.length === 0) return;
  forms = currentForms;
  notifyPageHasLoginForm(currentForms.length);

  const form = findFormByField(forms, target);
  if (!form) return;
  lastFocusedField = target;

  if (candidates.length === 0) {
    if (!loadPromise && Date.now() - lastLoadAt > 3000) void ensureCandidates();
    // 未匹配到系统时不主动弹“未找到”，只保留钥匙按钮；点按钮后再解释原因
    if (candidateStatus?.matched) showStatusFor(form, target);
  } else {
    showPickerFor(form, target);
  }

  // 放在面板之后：关闭旧面板会顺带隐藏钥匙按钮
  showAutofillTrigger({ anchor: target, onClick: () => togglePicker(target) });
}

function onFocusOut(): void {
  window.setTimeout(() => {
    if (getActiveAccountPicker()) return;
    const active = document.activeElement;
    if (active instanceof HTMLInputElement) {
      const currentForms = detectLoginForm();
      if (findFormByField(currentForms, active)) return;
    }
    hideAutofillTrigger();
  }, 120);
}

function togglePicker(anchor: HTMLElement): void {
  const existing = getActiveAccountPicker();
  if (existing) {
    existing.close();
    return;
  }

  if (candidates.length === 0) {
    const currentForms = detectLoginForm();
    if (currentForms.length === 0) return;
    forms = currentForms;
    const field = anchor instanceof HTMLInputElement ? anchor : undefined;
    const form = (field && findFormByField(forms, field)) || pickForm(forms);
    void ensureCandidates().then(() => {
      if (candidates.length > 0) showPickerFor(form, anchor);
      else showStatusFor(form, anchor);
    });
    return;
  }

  const currentForms = detectLoginForm();
  if (currentForms.length === 0) return;
  forms = currentForms;

  const field = anchor instanceof HTMLInputElement ? anchor : undefined;
  const form = (field && findFormByField(forms, field)) || pickForm(forms);
  showPickerFor(form, anchor);
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'visible' && shouldAutoShowPanel()) {
    scheduleAutoPicker();
  }
}

function onUrlChanged(): void {
  resetForUrl();
}

function checkUrlChange(): void {
  if (!loadedForUrl) return;
  if (location.href !== loadedForUrl) resetForUrl();
}

/** SPA 路由切换后重新识别表单和账号 */
function resetForUrl(): void {
  hideAutofillTrigger();
  getActiveAccountPicker()?.close();

  candidates = [];
  candidateStatus = null;
  lastPickedAccountId = null;
  loadPromise = null;
  autoPickerShownForUrl = '';
  notifiedForUrl = '';
  userPicked = false;
  lastFocusedField = null;
  loadedForUrl = location.href;

  if (autoPickerTimer !== undefined) {
    window.clearTimeout(autoPickerTimer);
    autoPickerTimer = undefined;
  }

  scanPage(true);
}

async function readLastPickedAccountId(): Promise<string | null> {
  try {
    const stored = await chrome.storage.local.get(LAST_PICKED_ACCOUNT_KEY);
    const value = stored?.[LAST_PICKED_ACCOUNT_KEY];
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

async function persistLastPickedAccountId(accountId: string): Promise<void> {
  try {
    await chrome.storage.local.set({ [LAST_PICKED_ACCOUNT_KEY]: accountId });
  } catch {
    // 存储失败不影响本次填充
  }
}

async function recordAccess(systemId: string): Promise<void> {
  try {
    await chrome.runtime.sendMessage({ type: 'RECORD_ACCESS', entityType: 'system', entityId: systemId });
  } catch {
    // 最近访问记录失败不影响填充
  }
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => window.setTimeout(resolve, ms));
}
