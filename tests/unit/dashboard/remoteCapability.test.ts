import { describe, it, expect, beforeEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import { useCloudSyncStore } from '../../../src/shared/stores/cloudSyncStore';
import { clearCloudConfig, writeCloudConfig } from '../../../src/shared/sync/syncStorage';
import { useRemoteReady } from '../../../src/dashboard/utils/useRemoteReady';
import ServerCard from '../../../src/dashboard/components/server/ServerCard.vue';
import type { Server } from '../../../src/shared/types/entities';

function server(): Server {
  return {
    id: 'srv-1',
    name: 'prod-order-01',
    ip: '10.20.1.11',
    sshPort: 22,
    username: 'deploy',
    password: { __encrypted: false, value: 'secret' },
    environment: 'production',
    favorite: false,
    createdAt: 1000,
    updatedAt: 1000,
  };
}

async function setCloudConfig(enabled: boolean, endpoint: string): Promise<void> {
  await writeCloudConfig({
    enabled,
    endpoint,
    token: { __encrypted: false, value: enabled ? 'token' : '' },
    clientId: 'client-1',
  });
}

describe('remote capability gating', () => {
  beforeEach(async () => {
    setActivePinia(createPinia());
    await clearCloudConfig();
  });

  it('is unavailable when no cloud config exists', async () => {
    const cloud = useCloudSyncStore();
    await cloud.load();
    expect(cloud.remoteReady).toBe(false);
  });

  it('is available only when cloud sync is enabled with an endpoint', async () => {
    await setCloudConfig(true, 'https://dock.example.com');
    const cloud = useCloudSyncStore();
    await cloud.load();
    expect(cloud.remoteReady).toBe(true);
  });

  it('stays unavailable when the endpoint is configured but sync is disabled', async () => {
    await setCloudConfig(false, 'https://dock.example.com');
    const cloud = useCloudSyncStore();
    await cloud.load();
    expect(cloud.remoteReady).toBe(false);
  });

  it('stays unavailable when enabled without an endpoint', async () => {
    await setCloudConfig(true, '');
    const cloud = useCloudSyncStore();
    await cloud.load();
    expect(cloud.remoteReady).toBe(false);
  });

  it('marks the config as loaded after load()', async () => {
    const cloud = useCloudSyncStore();
    expect(cloud.loaded).toBe(false);
    await cloud.load();
    expect(cloud.loaded).toBe(true);
  });

  it('exposes the same state through useRemoteReady', async () => {
    await setCloudConfig(true, 'https://dock.example.com');
    const cloud = useCloudSyncStore();
    await cloud.load();
    const ready = useRemoteReady();
    expect(ready.value).toBe(true);
  });
});

describe('ServerCard connect entry', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('shows the connect button when remote is ready', () => {
    const wrapper = mount(ServerCard, { props: { server: server(), canConnect: true } });
    expect(wrapper.text()).toContain('连接');
    expect(wrapper.text()).toContain('复制 IP');
  });

  it('hides the connect button when remote is unavailable', () => {
    const wrapper = mount(ServerCard, { props: { server: server(), canConnect: false } });
    expect(wrapper.text()).not.toContain('连接');
    expect(wrapper.text()).toContain('复制 IP');
  });
});
