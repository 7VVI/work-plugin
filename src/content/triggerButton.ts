import { TRIGGER_HOST_ID } from './constants';

export interface AutofillTriggerOptions {
  /** 触发按钮贴靠的输入框 */
  anchor: HTMLElement;
  onClick: () => void;
}

interface ActiveTrigger {
  host: HTMLElement;
  anchor: HTMLElement;
  onClick: () => void;
  position: () => void;
  detach: () => void;
}

let activeTrigger: ActiveTrigger | null = null;

const SIZE = 24;

/**
 * 在输入框右侧显示一个 Dock 钥匙按钮（类似 Chrome 的密码图标）。
 * 点击后由调用方切换账号选择面板。
 */
export function showAutofillTrigger(options: AutofillTriggerOptions): void {
  if (activeTrigger?.anchor === options.anchor) {
    activeTrigger.onClick = options.onClick;
    activeTrigger.position();
    return;
  }

  hideAutofillTrigger();

  const host = document.createElement('div');
  host.id = TRIGGER_HOST_ID;
  host.style.cssText =
    `display:block; position:fixed; top:0; left:0; z-index:2147483646; width:${SIZE}px; height:${SIZE}px;`;

  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      :host { display: block; }
      button {
        all: unset; box-sizing: border-box; width: ${SIZE}px; height: ${SIZE}px;
        display: flex; align-items: center; justify-content: center;
        background: #ffffff; color: #2563eb; border: 1px solid #d1d5db; border-radius: 6px;
        box-shadow: 0 1px 3px rgba(15, 23, 42, 0.14); cursor: pointer;
        transition: background 120ms ease, border-color 120ms ease;
      }
      button:hover { background: #eff6ff; border-color: #93c5fd; }
      button:active { transform: translateY(1px); }
      @media (prefers-color-scheme: dark) {
        button { background: #1f2937; color: #93c5fd; border-color: #4b5563; }
        button:hover { background: #374151; border-color: #60a5fa; }
      }
    </style>
    <button type="button" title="Dock 密码填充" aria-label="Dock 密码填充">
      <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <path d="M0 8a4 4 0 0 1 7.465-2H14a.5.5 0 0 1 .354.146l1.5 1.5a.5.5 0 0 1 0 .708l-1.5 1.5a.5.5 0 0 1-.708 0L13 9.207l-.646.647a.5.5 0 0 1-.708 0L11 9.207l-.646.647a.5.5 0 0 1-.708 0L9 9.207l-.646.647A.5.5 0 0 1 8 10h-.535A4 4 0 0 1 0 8zm4-3a3 3 0 1 0 2.712 4.285A.5.5 0 0 1 7.163 9h.63l.853-.854a.5.5 0 0 1 .708 0l.646.647.646-.647a.5.5 0 0 1 .708 0l.646.647.646-.647a.5.5 0 0 1 .708 0l.646.647.793-.793-1-1h-6.63a.5.5 0 0 1-.451-.285A3 3 0 0 0 4 5z"/>
      </svg>
    </button>
  `;

  const button = shadow.querySelector<HTMLButtonElement>('button');
  if (!button) return;

  const position = () => {
    if (!activeTrigger || activeTrigger.host !== host) return;
    if (!options.anchor.isConnected) {
      hideAutofillTrigger();
      return;
    }
    const rect = options.anchor.getBoundingClientRect();
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;

    if (viewportHeight > 0 && (rect.bottom < 0 || rect.top > viewportHeight)) {
      hideAutofillTrigger();
      return;
    }

    let left = rect.right + 6;
    if (viewportWidth > 0 && left + SIZE > viewportWidth - 4) left = rect.right - SIZE - 6;
    if (left < 4) left = 4;

    let top = rect.top + (rect.height - SIZE) / 2;
    if (viewportHeight > 0) top = Math.max(4, Math.min(top, viewportHeight - SIZE - 4));

    host.style.left = `${Math.round(left)}px`;
    host.style.top = `${Math.round(top)}px`;
  };

  const onMouseDown = (event: Event) => {
    // 保持输入框焦点，点击按钮不会被页面当成 blur
    event.preventDefault();
  };
  const onClick = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
    if (activeTrigger?.host === host) activeTrigger.onClick();
  };
  const onViewportChange = () => position();

  button.addEventListener('mousedown', onMouseDown);
  button.addEventListener('click', onClick);
  window.addEventListener('resize', onViewportChange);
  window.addEventListener('scroll', onViewportChange, true);

  const detach = () => {
    button.removeEventListener('mousedown', onMouseDown);
    button.removeEventListener('click', onClick);
    window.removeEventListener('resize', onViewportChange);
    window.removeEventListener('scroll', onViewportChange, true);
    host.remove();
  };

  activeTrigger = { host, anchor: options.anchor, onClick: options.onClick, position, detach };

  (document.body ?? document.documentElement).appendChild(host);
  position();
}

export function hideAutofillTrigger(): void {
  const trigger = activeTrigger;
  if (!trigger) return;
  activeTrigger = null;
  trigger.detach();
}

export function getAutofillTriggerHost(): HTMLElement | null {
  return activeTrigger?.host ?? null;
}
