import type { FillResolution } from '../shared/services/autoFillService';
import type { AutoFillPayload } from '../shared/types/messages';

/**
 * 把匹配结果转换成发给内容脚本的填充指令。
 * 多账号时同时带上默认账号和候选列表：内容脚本会先填默认账号，
 * 再在输入框下方展示选择面板供用户切换。
 */
export function toAutoFillPayload(
  resolution: FillResolution,
  targetUrl?: string,
): AutoFillPayload | null {
  const { autoFill, picker } = resolution;
  if (!autoFill && picker.length === 0) return null;

  return {
    ...(autoFill ? { account: autoFill } : {}),
    ...(picker.length > 0 ? { picker } : {}),
    ...(targetUrl ? { targetUrl } : {}),
  };
}
