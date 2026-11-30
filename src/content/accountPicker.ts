import { PICKER_HOST_ID, TRIGGER_HOST_ID } from './constants';
import type { AccountMatch } from '../shared/types/messages';

export interface AccountPickerStatus {
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
}

export interface AccountPickerOptions {
  accounts: AccountMatch[];
  /** 面板锚点：通常是当前聚焦的用户名/密码输入框 */
  anchor: HTMLElement;
  /** 初始高亮的账号 id（通常是默认账号） */
  initialAccountId?: string;
  /** 没有账号时展示的状态说明（保险库锁定 / 未匹配站点 / 无账号） */
  status?: AccountPickerStatus;
  onSelect: (match: AccountMatch) => void;
  onClose?: () => void;
}

export interface AccountPickerHandle {
  readonly host: HTMLElement;
  readonly anchor: HTMLElement;
  close(): void;
  isOpen(): boolean;
  /** 当前过滤条件下可见的账号 */
  getVisibleAccounts(): AccountMatch[];
  /** 当前键盘高亮的账号 */
  getHighlightedAccount(): AccountMatch | null;
}

let activePicker: AccountPickerHandle | null = null;

const AVATAR_COLORS = ['#2563eb', '#7c3aed', '#db2777', '#ea580c', '#0891b2', '#059669', '#4f46e5', '#b45309'];

const KEY_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M0 8a4 4 0 0 1 7.465-2H14a.5.5 0 0 1 .354.146l1.5 1.5a.5.5 0 0 1 0 .708l-1.5 1.5a.5.5 0 0 1-.708 0L13 9.207l-.646.647a.5.5 0 0 1-.708 0L11 9.207l-.646.647a.5.5 0 0 1-.708 0L9 9.207l-.646.647A.5.5 0 0 1 8 10h-.535A4 4 0 0 1 0 8zm4-3a3 3 0 1 0 2.712 4.285A.5.5 0 0 1 7.163 9h.63l.853-.854a.5.5 0 0 1 .708 0l.646.647.646-.647a.5.5 0 0 1 .708 0l.646.647.646-.647a.5.5 0 0 1 .708 0l.646.647.793-.793-1-1h-6.63a.5.5 0 0 1-.451-.285A3 3 0 0 0 4 5z"/></svg>`;

const CLOSE_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4.646 4.646a.5.5 0 0 1 .708 0L8 7.293l2.646-2.647a.5.5 0 1 1 .708.708L8.707 8l2.647 2.646a.5.5 0 0 1-.708.708L8 8.707l-2.646 2.647a.5.5 0 0 1-.708-.708L7.293 8 4.646 5.354a.5.5 0 0 1 0-.708z"/></svg>`;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]!));
}

function avatarColor(name: string): string {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length]!;
}

function firstChar(name: string): string {
  return Array.from(name.trim())[0]?.toUpperCase() ?? '?';
}

class AccountPicker implements AccountPickerHandle {
  readonly host: HTMLElement;
  readonly anchor: HTMLElement;

  private readonly options: AccountPickerOptions;
  private readonly accounts: AccountMatch[];
  private readonly showSystemName: boolean;
  private readonly shadow: ShadowRoot;
  private readonly panel: HTMLElement;
  private readonly list: HTMLElement;
  private readonly search: HTMLInputElement | null;
  private readonly hasSearch: boolean;

  private filtered: AccountMatch[];
  private highlighted: number;
  private query = '';
  private closed = false;

  constructor(options: AccountPickerOptions) {
    this.options = options;
    this.anchor = options.anchor;
    this.accounts = options.accounts.slice();
    this.showSystemName = new Set(this.accounts.map(a => a.systemId)).size > 1;
    this.hasSearch = this.accounts.length > 4;
    this.filtered = this.accounts.slice();
    this.highlighted = this.resolveInitialHighlight();

    this.host = document.createElement('div');
    this.host.id = PICKER_HOST_ID;
    this.host.style.cssText =
      'display:block; position:fixed; top:0; left:0; z-index:2147483647; margin:0; padding:0;';

    this.shadow = this.host.attachShadow({ mode: 'open' });
    this.shadow.innerHTML = this.template();

    const panel = this.shadow.querySelector<HTMLElement>('.panel');
    const list = this.shadow.querySelector<HTMLElement>('.list');
    if (!panel || !list) throw new Error('Dock account picker failed to render');
    this.panel = panel;
    this.list = list;
    this.search = this.shadow.querySelector<HTMLInputElement>('.search');
  }

  mount(): void {
    const parent = document.body ?? document.documentElement;
    parent.appendChild(this.host);

    this.renderList();
    this.position();

    this.list.addEventListener('click', this.onListClick);
    this.list.addEventListener('mousedown', this.onListMouseDown);
    this.shadow.querySelector('.close')?.addEventListener('click', this.onCloseClick);
    this.shadow.querySelector('.close')?.addEventListener('mousedown', this.onListMouseDown);
    this.search?.addEventListener('input', this.onSearchInput);

    window.addEventListener('keydown', this.onDocumentKeyDown, true);
    window.addEventListener('pointerdown', this.onDocumentPointerDown, true);
    window.addEventListener('resize', this.onViewportChange);
    window.addEventListener('scroll', this.onViewportChange, true);

    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => this.position());
    }
  }

  isOpen(): boolean {
    return !this.closed;
  }

  getVisibleAccounts(): AccountMatch[] {
    return this.filtered.slice();
  }

  getHighlightedAccount(): AccountMatch | null {
    return this.filtered[this.highlighted] ?? null;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;

    this.list.removeEventListener('click', this.onListClick);
    this.list.removeEventListener('mousedown', this.onListMouseDown);
    this.shadow.querySelector('.close')?.removeEventListener('click', this.onCloseClick);
    this.shadow.querySelector('.close')?.removeEventListener('mousedown', this.onListMouseDown);
    this.search?.removeEventListener('input', this.onSearchInput);

    window.removeEventListener('keydown', this.onDocumentKeyDown, true);
    window.removeEventListener('pointerdown', this.onDocumentPointerDown, true);
    window.removeEventListener('resize', this.onViewportChange);
    window.removeEventListener('scroll', this.onViewportChange, true);

    this.host.remove();
    if (activePicker === this) activePicker = null;
    this.options.onClose?.();
  }

  private resolveInitialHighlight(): number {
    const preferredId = this.options.initialAccountId;
    if (preferredId) {
      const index = this.accounts.findIndex(m => m.account.id === preferredId);
      if (index >= 0) return index;
    }
    const defaultIndex = this.accounts.findIndex(m => m.account.isDefault);
    return defaultIndex >= 0 ? defaultIndex : 0;
  }

  private template(): string {
    return `
      <style>
        :host { display: block; }
        * { box-sizing: border-box; }
        .panel {
          --bg: #ffffff;
          --fg: #111827;
          --muted: #6b7280;
          --border: #e5e7eb;
          --hover: #f3f4f6;
          --active: #eff6ff;
          --brand: #2563eb;
          width: 100%;
          overflow: hidden;
          background: var(--bg);
          color: var(--fg);
          border: 1px solid var(--border);
          border-radius: 12px;
          box-shadow: 0 12px 32px rgba(15, 23, 42, 0.18), 0 2px 6px rgba(15, 23, 42, 0.08);
          font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
          animation: dock-picker-in 120ms ease-out;
        }
        @keyframes dock-picker-in {
          from { opacity: 0; transform: translateY(-4px) scale(0.99); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        .header { display: flex; align-items: center; gap: 8px; padding: 10px 12px 8px; }
        .brand { display: inline-flex; align-items: center; gap: 6px; color: var(--brand); font-weight: 600; font-size: 12px; }
        .count { color: var(--muted); font-size: 12px; }
        .close {
          margin-left: auto; display: inline-flex; align-items: center; justify-content: center;
          width: 22px; height: 22px; padding: 0; border: 0; border-radius: 6px;
          background: transparent; color: var(--muted); cursor: pointer;
        }
        .close:hover { background: var(--hover); color: var(--fg); }
        .search-wrap { padding: 0 10px 8px; }
        .search {
          width: 100%; padding: 6px 8px; border: 1px solid var(--border); border-radius: 7px;
          background: transparent; color: var(--fg); font: inherit; outline: none;
        }
        .search::placeholder { color: var(--muted); }
        .search:focus { border-color: var(--brand); box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.15); }
        .list { max-height: 264px; overflow-y: auto; padding: 4px 6px 6px; overscroll-behavior: contain; }
        .item {
          display: flex; align-items: center; gap: 10px; padding: 8px; border-radius: 8px;
          cursor: pointer; user-select: none; outline: none;
        }
        .item:hover { background: var(--hover); }
        .item.active { background: var(--active); }
        .avatar {
          flex: 0 0 28px; width: 28px; height: 28px; border-radius: 50%;
          display: inline-flex; align-items: center; justify-content: center;
          color: #fff; font-size: 12px; font-weight: 600; text-transform: uppercase;
        }
        .main { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 2px; }
        .row1 { display: flex; align-items: center; gap: 6px; min-width: 0; }
        .username { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
        .row2 { display: flex; align-items: center; gap: 6px; min-width: 0; color: var(--muted); font-size: 11.5px; }
        .role, .system { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 120px; }
        .role { color: #1d4ed8; }
        .system { color: var(--muted); }
        .dot { color: var(--border); }
        .mask { letter-spacing: 1px; color: var(--muted); }
        .badge {
          flex: 0 0 auto; padding: 1px 5px; border-radius: 4px; font-size: 10.5px; line-height: 1.5;
        }
        .badge-default { background: #eff6ff; color: #1d4ed8; }
        .enter { flex: 0 0 auto; color: var(--muted); font-size: 12px; opacity: 0; }
        .item.active .enter { opacity: 1; }
        .empty { padding: 18px 10px; text-align: center; color: var(--muted); font-size: 12px; }
        .state { padding: 16px 14px 14px; text-align: center; }
        .state-title { color: var(--fg); font-size: 13px; font-weight: 600; }
        .state-desc { margin-top: 4px; color: var(--muted); font-size: 11.5px; line-height: 1.5; }
        .state-action {
          margin-top: 12px; padding: 6px 12px; border: 0; border-radius: 6px;
          background: var(--brand); color: #fff; font: inherit; font-size: 12px;
          cursor: pointer;
        }
        .state-action:hover { filter: brightness(1.08); }
        .footer {
          display: flex; align-items: center; justify-content: space-between; gap: 8px;
          padding: 7px 12px; border-top: 1px solid var(--border);
          color: var(--muted); font-size: 11px;
        }
        .hint { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        @media (prefers-color-scheme: dark) {
          .panel {
            --bg: #1f2937;
            --fg: #f9fafb;
            --muted: #9ca3af;
            --border: #374151;
            --hover: #374151;
            --active: #1e3a8a;
            --brand: #60a5fa;
          }
          .role { color: #93c5fd; }
          .badge-default { background: #1e3a8a; color: #bfdbfe; }
        }
      </style>
      <div class="panel" role="dialog" aria-label="Dock 账号选择">
        <div class="header">
          <span class="brand">${KEY_ICON}<span>Dock 密码填充</span></span>
          <span class="count">${this.accounts.length} 个账号</span>
          <button type="button" class="close" aria-label="关闭">${CLOSE_ICON}</button>
        </div>
        ${this.hasSearch
          ? '<div class="search-wrap"><input class="search" type="search" placeholder="搜索账号、角色或系统" autocomplete="off" spellcheck="false" /></div>'
          : ''}
        <div class="list" role="listbox" aria-label="账号列表"></div>
        <div class="footer">
          <span class="hint">${this.accounts.length > 0 ? '↑↓ 选择 · Enter 填充 · Esc 关闭' : 'Dock 会自动匹配当前站点的账号'}</span>
          <span>自动填充</span>
        </div>
      </div>
    `;
  }

  private itemHtml(match: AccountMatch, index: number): string {
    const { account, systemName } = match;
    const role = account.role?.trim();
    const active = index === this.highlighted;
    const secondary = [
      this.showSystemName ? `<span class="system">${escapeHtml(systemName)}</span>` : '',
      role ? `<span class="role">${escapeHtml(role)}</span>` : '',
      '<span class="mask">••••••••</span>',
    ].filter(Boolean).join('<span class="dot">·</span>');

    return `
      <div class="item${active ? ' active' : ''}" role="option" aria-selected="${active}" data-idx="${index}" title="${escapeHtml(account.username)}">
        <span class="avatar" style="background:${avatarColor(account.username)}">${escapeHtml(firstChar(account.username))}</span>
        <span class="main">
          <span class="row1">
            <span class="username">${escapeHtml(account.username)}</span>
            ${account.isDefault ? '<span class="badge badge-default">默认</span>' : ''}
          </span>
          <span class="row2">${secondary}</span>
        </span>
        <span class="enter">↵</span>
      </div>
    `;
  }

  private renderList(): void {
    this.filtered = this.accounts.filter(match => {
      if (!this.query) return true;
      const haystack = `${match.account.username} ${match.account.role} ${match.systemName}`.toLowerCase();
      return haystack.includes(this.query);
    });

    if (this.filtered.length === 0) {
      this.renderEmptyState();
      this.highlighted = 0;
      return;
    }

    if (this.highlighted >= this.filtered.length) this.highlighted = this.filtered.length - 1;
    this.list.innerHTML = this.filtered.map((match, index) => this.itemHtml(match, index)).join('');
  }

  private renderEmptyState(): void {
    // 本来就没有账号时展示状态说明；有账号只是被搜索条件过滤掉时展示普通空态
    const status = this.accounts.length === 0 ? this.options.status : undefined;
    if (!status) {
      this.list.innerHTML = '<div class="empty">没有匹配的账号</div>';
      return;
    }

    this.list.innerHTML = `
      <div class="state">
        <div class="state-title">${escapeHtml(status.title)}</div>
        ${status.description ? `<div class="state-desc">${escapeHtml(status.description)}</div>` : ''}
        ${status.actionLabel ? `<button type="button" class="state-action">${escapeHtml(status.actionLabel)}</button>` : ''}
      </div>
    `;
  }

  private updateHighlight(): void {
    const items = this.list.querySelectorAll<HTMLElement>('.item');
    items.forEach((item, index) => {
      const active = index === this.highlighted;
      item.classList.toggle('active', active);
      item.setAttribute('aria-selected', String(active));
    });
    const current = items[this.highlighted];
    if (current && typeof current.scrollIntoView === 'function') {
      current.scrollIntoView({ block: 'nearest' });
    }
  }

  private setHighlight(next: number): void {
    if (this.filtered.length === 0) return;
    this.highlighted = Math.max(0, Math.min(next, this.filtered.length - 1));
    this.updateHighlight();
  }

  private choose(match: AccountMatch | null): void {
    if (this.closed || !match) return;
    const onSelect = this.options.onSelect;
    this.close();
    onSelect(match);
  }

  private position(): void {
    if (this.closed) return;
    if (!this.anchor.isConnected) {
      this.close();
      return;
    }

    const rect = this.anchor.getBoundingClientRect();
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
    if (viewportHeight > 0 && (rect.bottom < 0 || rect.top > viewportHeight)) {
      this.close();
      return;
    }
    const width = Math.max(280, Math.min(370, rect.width || 300));
    const height = this.panel.offsetHeight || 288;

    let left = rect.left;
    if (viewportWidth > 0) {
      if (left + width > viewportWidth - 8) left = viewportWidth - width - 8;
      if (left < 8) left = 8;
    }

    let top = rect.bottom + 6;
    if (viewportHeight > 0 && top + height > viewportHeight - 8) {
      const above = rect.top - height - 6;
      top = above >= 8 ? above : Math.max(8, viewportHeight - height - 8);
    }

    this.host.style.width = `${Math.round(width)}px`;
    this.host.style.left = `${Math.round(Math.max(0, left))}px`;
    this.host.style.top = `${Math.round(Math.max(0, top))}px`;
  }

  private readonly onListClick = (event: Event): void => {
    const target = event.target as HTMLElement | null;
    const action = target?.closest<HTMLElement>('.state-action');
    if (action) {
      const onAction = this.options.status?.onAction;
      this.close();
      onAction?.();
      return;
    }

    const item = target?.closest<HTMLElement>('.item');
    if (!item) return;
    const index = Number(item.dataset.idx);
    this.choose(this.filtered[index] ?? null);
  };

  private readonly onListMouseDown = (event: Event): void => {
    // 保持登录输入框焦点，避免页面因 blur 收起自己的下拉框
    event.preventDefault();
  };

  private readonly onCloseClick = (): void => {
    this.close();
  };

  private readonly onSearchInput = (): void => {
    this.query = this.search?.value.trim().toLowerCase() ?? '';
    this.highlighted = 0;
    this.renderList();
    this.updateHighlight();
    this.position();
  };

  private readonly onDocumentKeyDown = (event: KeyboardEvent): void => {
    if (this.closed) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.close();
      return;
    }
    if (this.filtered.length === 0) return;

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        event.stopPropagation();
        this.setHighlight(this.highlighted + 1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        event.stopPropagation();
        this.setHighlight(this.highlighted - 1);
        break;
      case 'Home':
        event.preventDefault();
        event.stopPropagation();
        this.setHighlight(0);
        break;
      case 'End':
        event.preventDefault();
        event.stopPropagation();
        this.setHighlight(this.filtered.length - 1);
        break;
      case 'Enter':
        event.preventDefault();
        event.stopPropagation();
        this.choose(this.filtered[this.highlighted] ?? null);
        break;
      default:
        break;
    }
  };

  private readonly onDocumentPointerDown = (event: Event): void => {
    if (this.closed) return;
    const path = event.composedPath();
    if (path.includes(this.host)) return;
    // 触发按钮自己负责切换面板，点击它时不要先关闭再打开
    if (path.some(node => node instanceof HTMLElement && node.id === TRIGGER_HOST_ID)) return;
    this.close();
  };

  private readonly onViewportChange = (): void => {
    this.position();
  };
}

/**
 * 在 anchor 输入框下方展示账号选择面板。
 * 没有账号但提供了 status 时同样展示状态说明；同一时间只保留一个面板。
 */
export function showAccountPicker(options: AccountPickerOptions): AccountPickerHandle | null {
  if (options.accounts.length === 0 && !options.status) return null;
  activePicker?.close();

  const picker = new AccountPicker(options);
  picker.mount();
  activePicker = picker;
  return picker;
}

export function closeAccountPicker(): void {
  activePicker?.close();
}

export function getActiveAccountPicker(): AccountPickerHandle | null {
  return activePicker;
}
