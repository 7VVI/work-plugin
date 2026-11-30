import { FILLED_INDICATOR_ID } from './constants';
import type { LoginForm } from './detector';

export interface FillableAccount {
  username: string;
  plainPassword: string;
}

/**
 * 把账号密码写入表单。
 * 使用原生 value setter + input/change 事件，兼容 React / Vue 等受控组件：
 * 直接赋值会被框架的 value tracker 判定为“没有变化”，从而不更新内部状态。
 */
export async function fillForm(form: LoginForm, account: FillableAccount): Promise<void> {
  const { usernameField, passwordField } = form;
  setNativeValue(usernameField, account.username);
  setNativeValue(passwordField, account.plainPassword);

  for (const field of [usernameField, passwordField]) {
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

function setNativeValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
}

/** 在页面顶部短暂提示填充结果 */
export function flashFilledIndicator(username?: string) {
  document.getElementById(FILLED_INDICATOR_ID)?.remove();

  const banner = document.createElement('div');
  banner.id = FILLED_INDICATOR_ID;
  banner.textContent = username ? `✓ Dock 已填充 ${username}` : '✓ Dock 已填充';
  banner.style.cssText = `
    position: fixed; top: 16px; right: 16px; z-index: 2147483647;
    background: #10b981; color: white; padding: 8px 14px;
    border-radius: 6px; font-size: 13px; font-family: sans-serif;
    box-shadow: 0 4px 12px rgba(0,0,0,0.15); transition: opacity 0.3s;
    max-width: 320px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    pointer-events: none;
  `;
  document.body.appendChild(banner);
  setTimeout(() => {
    banner.style.opacity = '0';
    setTimeout(() => banner.remove(), 300);
  }, 1500);
}
