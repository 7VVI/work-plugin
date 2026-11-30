import { describe, it, expect, afterEach, vi } from 'vitest';
import { closeAccountPicker, showAccountPicker } from '../../../src/content/accountPicker';
import { PICKER_HOST_ID } from '../../../src/content/constants';
import type { AccountMatch } from '../../../src/shared/types/messages';

function account(username: string, options: { isDefault?: boolean; systemName?: string; role?: string } = {}): AccountMatch {
  const systemName = options.systemName ?? '示例系统';
  return {
    systemId: systemName,
    systemName,
    account: {
      id: `acc-${username}`,
      systemId: systemName,
      role: options.role ?? '管理员',
      username,
      password: { __encrypted: false, value: `${username}-secret` },
      plainPassword: `${username}-secret`,
      isDefault: options.isDefault ?? false,
      createdAt: 1000,
      updatedAt: 1000,
    },
  };
}

function mockRect(element: HTMLElement, top: number, left: number, width = 280, height = 32): void {
  element.getBoundingClientRect = () =>
    ({
      width,
      height,
      top,
      left,
      right: left + width,
      bottom: top + height,
      x: left,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;
}

function pickerHost(): HTMLElement {
  const host = document.getElementById(PICKER_HOST_ID);
  expect(host).not.toBeNull();
  return host!;
}

function items(): HTMLElement[] {
  return Array.from(pickerHost().shadowRoot!.querySelectorAll<HTMLElement>('.item'));
}

function pressKey(key: string): void {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

describe('accountPicker', () => {
  afterEach(() => {
    closeAccountPicker();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('renders every account anchored to the input and highlights the initial account', () => {
    const anchor = document.createElement('input');
    document.body.appendChild(anchor);
    mockRect(anchor, 100, 40);

    const accounts = [
      account('admin', { isDefault: true }),
      account('guest'),
      account('operator', { role: '运维' }),
    ];
    showAccountPicker({
      accounts,
      anchor,
      initialAccountId: 'acc-guest',
      onSelect: vi.fn(),
    });

    const rows = items();
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toContain('admin');
    expect(rows[0]!.textContent).toContain('默认');
    expect(rows[1]!.classList.contains('active')).toBe(true);
    expect(rows[2]!.textContent).toContain('运维');

    // 密码只以掩码形式出现，绝不写入 DOM
    const text = pickerHost().shadowRoot!.textContent ?? '';
    expect(text).not.toContain('admin-secret');
    expect(text).toContain('••••••••');

    const host = pickerHost();
    expect(host.style.top).toBe('138px');
    expect(host.style.left).toBe('40px');
  });

  it('fills the clicked account and closes the panel', () => {
    const anchor = document.createElement('input');
    document.body.appendChild(anchor);
    mockRect(anchor, 100, 40);

    const accounts = [account('admin', { isDefault: true }), account('guest')];
    const onSelect = vi.fn();
    showAccountPicker({ accounts, anchor, onSelect });

    items()[1]!.click();

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(accounts[1]);
    expect(document.getElementById(PICKER_HOST_ID)).toBeNull();
  });

  it('supports arrow keys and Enter without typing into the page', () => {
    const anchor = document.createElement('input');
    document.body.appendChild(anchor);
    mockRect(anchor, 100, 40);

    const accounts = [account('admin', { isDefault: true }), account('guest')];
    const onSelect = vi.fn();
    showAccountPicker({ accounts, anchor, onSelect });

    pressKey('ArrowDown');
    pressKey('Enter');

    expect(onSelect).toHaveBeenCalledWith(accounts[1]);
  });

  it('filters accounts with the search box', () => {
    const anchor = document.createElement('input');
    document.body.appendChild(anchor);
    mockRect(anchor, 100, 40);

    const accounts = Array.from({ length: 6 }, (_, index) => account(`user-${index}`));
    showAccountPicker({ accounts, anchor, onSelect: vi.fn() });

    const search = pickerHost().shadowRoot!.querySelector<HTMLInputElement>('.search');
    expect(search).not.toBeNull();
    search!.value = 'user-4';
    search!.dispatchEvent(new Event('input', { bubbles: true }));

    expect(items()).toHaveLength(1);
    expect(items()[0]!.textContent).toContain('user-4');
  });

  it('closes on Escape and outside click', () => {
    const anchor = document.createElement('input');
    document.body.appendChild(anchor);
    mockRect(anchor, 100, 40);

    const accounts = [account('admin'), account('guest')];
    showAccountPicker({ accounts, anchor, onSelect: vi.fn() });
    pressKey('Escape');
    expect(document.getElementById(PICKER_HOST_ID)).toBeNull();

    showAccountPicker({ accounts, anchor, onSelect: vi.fn() });
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(document.getElementById(PICKER_HOST_ID)).toBeNull();
  });

  it('shows a status message and action when there is no account', () => {
    const anchor = document.createElement('input');
    document.body.appendChild(anchor);
    mockRect(anchor, 100, 40);

    const onAction = vi.fn();
    showAccountPicker({
      accounts: [],
      anchor,
      status: {
        title: 'Dock 保险库已锁定',
        description: '需要先解锁主密码',
        actionLabel: '打开 Dock 解锁',
        onAction,
      },
      onSelect: vi.fn(),
    });

    const text = pickerHost().shadowRoot!.textContent ?? '';
    expect(text).toContain('Dock 保险库已锁定');
    expect(text).toContain('打开 Dock 解锁');

    const action = pickerHost().shadowRoot!.querySelector<HTMLElement>('.state-action');
    action!.click();
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(document.getElementById(PICKER_HOST_ID)).toBeNull();
  });

  it('shows the system name only when candidates come from multiple systems', () => {
    const anchor = document.createElement('input');
    document.body.appendChild(anchor);
    mockRect(anchor, 100, 40);

    showAccountPicker({
      accounts: [account('a', { systemName: '项目 A' }), account('b', { systemName: '项目 B' })],
      anchor,
      onSelect: vi.fn(),
    });
    expect(pickerHost().shadowRoot!.textContent).toContain('项目 A');
    expect(pickerHost().shadowRoot!.textContent).toContain('项目 B');

    closeAccountPicker();
    showAccountPicker({
      accounts: [account('a'), account('b')],
      anchor,
      onSelect: vi.fn(),
    });
    expect(pickerHost().shadowRoot!.textContent).not.toContain('示例系统');
  });
});
