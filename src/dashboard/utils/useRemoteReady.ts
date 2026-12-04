import { computed, type ComputedRef } from 'vue';
import { isWeb } from '@shared/platform';
import { useCloudSyncStore } from '@shared/stores/cloudSyncStore';

/**
 * 远程能力（SSH 终端、数据库工作台）是否可用。
 *
 * 这两项功能都由服务端执行：扩展端需要先启用云端同步并配置地址/Token，
 * 否则 createSshCloudClient 会直接抛 CloudNotConfiguredError。
 * Web 控制台与后端同源，始终可用。
 */
export function useRemoteReady(): ComputedRef<boolean> {
  const cloud = useCloudSyncStore();
  return computed(() => isWeb || cloud.remoteReady);
}
