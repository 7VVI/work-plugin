import type { Account } from './entities';

export type Message =
  | { type: 'GET_MATCHING_ACCOUNTS'; url: string }
  | { type: 'GET_SYSTEM_FOR_URL'; url: string }
  | { type: 'RECORD_ACCESS'; entityType: 'system' | 'server' | 'middleware'; entityId: string; role?: string }
  | { type: 'PAGE_HAS_LOGIN_FORM'; count: number }
  | { type: 'CRYPTO_KEY_SYNC'; keyBytes: ArrayBuffer }
  | { type: 'CRYPTO_ACTIVITY' }
  | { type: 'LOCK_CRYPTO' }
  | { type: 'OPEN_DASHBOARD'; hash?: string }
  | { type: 'TRIGGER_FILL' }
  | { type: 'AUTO_FILL'; payload: AutoFillPayload };

/**
 * 自动填充消息：
 * - account：可以直接填充的唯一/默认账号；
 * - picker：候选账号列表，内容脚本会渲染账号选择面板。
 * 两者可以同时存在（多账号且配置了默认账号时，先填默认账号再展示面板供切换）。
 */
export interface AutoFillPayload {
  account?: AccountMatch;
  picker?: AccountMatch[];
  /** 计算账号时的文档 URL；内容脚本据此避免把账号填进已导航的 frame */
  targetUrl?: string;
}

/** 内容脚本对 AUTO_FILL 的处理结果 */
export interface AutoFillResponse {
  /** 是否已把账号密码写入表单（已存在相同内容也算已填充） */
  filled: boolean;
  /** 是否已展示账号选择面板 */
  pickerShown?: boolean;
}

export interface MessageResponse<T = unknown> {
  data?: T;
  error?: string;
}

export interface AccountMatch {
  systemId: string;
  systemName: string;
  account: Account & { plainPassword: string };
}
