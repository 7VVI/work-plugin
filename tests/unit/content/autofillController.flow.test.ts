import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { PICKER_HOST_ID, LAST_PICKED_ACCOUNT_KEY } from '../../../src/content/constants';
import type { AccountMatch } from '../../../src/shared/types/messages';
import type { LoginForm } from '../../../src/content/detector';

type Controller = typeof import('../../../src/content/autofillController');

function account(username: string, options: { isDefault?: boolean; systemName?: string } = {}): AccountMatch {
  const systemName = options.systemName ?? '示例系统';
  return {
    systemId: systemName,
    systemName,
    account: {
      id: `acc-${username}`,
      systemId: systemName,
      role: '管理员',
      username,
      password: { __encrypted: false, value: `${username}-secret` },
      plainPassword: `${username}-secret`,
      isDefault: options.isDefault ?? false,
      createdAt: 1000,
      updatedAt: 1000,
    },
  };
}

function mockRect(element: HTMLElement, top: number): void {
  element.getBoundingClientRect = () =>
    ({
      width: 280,
      height: 32,
      top,
      left: 40,
      right: 320,
      bottom: top + 32,
      x: 40,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;
}

function setupForm(): LoginForm {
  document.body.innerHTML = `
    <form>
      <input id="user" type="text" />
      <input id="pwd" type="password" />
    </form>`;
  const usernameField = document.getElementById('user') as HTMLInputElement;
  const passwordField = document.getElementById('pwd') as HTMLInputElement;
  mockRect(usernameField, 100);
  mockRect(passwordField, 140);
  return { form: document.querySelector('form'), usernameField, passwordField };
}

function panelItems(): HTMLElement[] {
  const host = document.getElementById(PICKER_HOST_ID);
  if (!host) return [];
  return Array.from(host.shadowRoot!.querySelectorAll<HTMLElement>('.item'));
}

async function loadController(): Promise<Controller> {
  return import('../../../src/content/autofillController');
}

describe('autofillController applyAutoFill', () => {
  beforeEach(async () => {
    vi.resetModules();
    document.body.innerHTML = '';
    await chrome.storage.local.remove(LAST_PICKED_ACCOUNT_KEY);
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('fills the default account and shows the picker when multiple accounts exist', async () => {
    const form = setupForm();
    const accounts = [account('admin', { isDefault: true }), account('guest')];
    const controller = await loadController();

    const result = await controller.applyAutoFill({ account: accounts[0], picker: accounts });

    expect(result.filled).toBe(true);
    expect(result.pickerShown).toBe(true);
    expect(form.usernameField.value).toBe('admin');
    expect(form.passwordField.value).toBe('admin-secret');
    expect(panelItems()).toHaveLength(2);
  });

  it('only shows the picker when no default account can be chosen', async () => {
    const form = setupForm();
    const accounts = [account('user1'), account('user2')];
    const controller = await loadController();

    const result = await controller.applyAutoFill({ picker: accounts });

    expect(result).toEqual({ filled: false, pickerShown: true });
    expect(form.usernameField.value).toBe('');
    expect(form.passwordField.value).toBe('');
    expect(panelItems()).toHaveLength(2);
  });

  it('shows a one-item picker when background cannot decide between systems', async () => {
    const form = setupForm();
    const accounts = [account('usera', { systemName: '项目 A' })];
    const controller = await loadController();

    const result = await controller.applyAutoFill({ picker: accounts });

    expect(result).toEqual({ filled: false, pickerShown: true });
    expect(form.usernameField.value).toBe('');
    expect(panelItems()).toHaveLength(1);

    panelItems()[0]!.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(form.usernameField.value).toBe('usera');
  });

  it('shows a one-item picker for a single account so the user can confirm it', async () => {
    const form = setupForm();
    const accounts = [account('admin', { isDefault: true })];
    const controller = await loadController();

    const result = await controller.applyAutoFill({ account: accounts[0] });

    expect(result).toEqual({ filled: true, pickerShown: true });
    expect(form.usernameField.value).toBe('admin');
    expect(panelItems()).toHaveLength(1);
    expect(panelItems()[0]!.textContent).toContain('admin');
  });

  it('manual fill resolves accounts in the current frame and fills a single match', async () => {
    const form = setupForm();
    const accounts = [account('admin', { isDefault: true })];
    vi.spyOn(chrome.runtime, 'sendMessage').mockResolvedValue({
      data: { accounts, matched: true, locked: false, systemNames: ['示例系统'] },
    });
    const controller = await loadController();

    const result = await controller.applyManualFill();

    expect(result.filled).toBe(true);
    expect(form.usernameField.value).toBe('admin');
    expect(form.passwordField.value).toBe('admin-secret');
  });

  it('manual fill shows the picker when the frame has multiple accounts', async () => {
    setupForm();
    const accounts = [account('admin', { isDefault: true }), account('guest')];
    vi.spyOn(chrome.runtime, 'sendMessage').mockResolvedValue({
      data: { accounts, matched: true, locked: false, systemNames: ['示例系统'] },
    });
    const controller = await loadController();

    const result = await controller.applyManualFill();

    expect(result).toEqual({ filled: false, pickerShown: true });
    expect(panelItems()).toHaveLength(2);
  });

  it('auto-opens a locked-vault status panel instead of failing silently', async () => {
    setupForm();
    vi.useFakeTimers();
    try {
      vi.spyOn(chrome.runtime, 'sendMessage').mockResolvedValue({
        data: { accounts: [], matched: true, locked: true, systemNames: ['订货平台'] },
      });
      const controller = await loadController();
      controller.initAutofill();

      await vi.advanceTimersByTimeAsync(800);

      const host = document.getElementById(PICKER_HOST_ID);
      expect(host).not.toBeNull();
      const text = host!.shadowRoot!.textContent ?? '';
      expect(text).toContain('保险库已锁定');
      expect(text).toContain('打开 Dock 解锁');
    } finally {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      vi.useRealTimers();
    }
  });

  it('fills the account picked from the panel', async () => {
    const form = setupForm();
    const accounts = [account('admin', { isDefault: true }), account('guest')];
    const controller = await loadController();
    await controller.applyAutoFill({ account: accounts[0], picker: accounts });

    panelItems()[1]!.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(form.usernameField.value).toBe('guest');
    expect(form.passwordField.value).toBe('guest-secret');
    expect(document.getElementById(PICKER_HOST_ID)).toBeNull();
    expect(await chrome.storage.local.get(LAST_PICKED_ACCOUNT_KEY))
      .toHaveProperty(LAST_PICKED_ACCOUNT_KEY, 'acc-guest');
  });

  it('ignores a queued fill whose target URL no longer matches the document', async () => {
    const form = setupForm();
    const accounts = [account('admin', { isDefault: true })];
    const controller = await loadController();

    const result = await controller.applyAutoFill({
      account: accounts[0],
      targetUrl: `${location.origin}/another-page`,
    });

    expect(result.filled).toBe(false);
    expect(form.usernameField.value).toBe('');
    expect(form.passwordField.value).toBe('');
    expect(panelItems()).toHaveLength(0);
  });

  it('does not overwrite a username the user already typed', async () => {
    const form = setupForm();
    form.usernameField.value = 'someone-else';
    const accounts = [account('admin', { isDefault: true }), account('guest')];
    const controller = await loadController();

    const result = await controller.applyAutoFill({ account: accounts[0], picker: accounts });

    expect(result.filled).toBe(false);
    expect(form.usernameField.value).toBe('someone-else');
    expect(form.passwordField.value).toBe('');
    expect(panelItems()).toHaveLength(2);
  });

  it('stops retrying and leaves the form untouched once it already has a password', async () => {
    const form = setupForm();
    const accounts = [account('admin', { isDefault: true })];
    const controller = await loadController();

    const first = await controller.applyAutoFill({ account: accounts[0] });
    form.usernameField.value = 'changed-by-user';
    const second = await controller.applyAutoFill({ account: accounts[0] });

    expect(first.filled).toBe(true);
    expect(second.filled).toBe(true);
    expect(form.usernameField.value).toBe('changed-by-user');
    expect(form.passwordField.value).toBe('admin-secret');
  });
});
