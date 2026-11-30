import { defineManifest } from '@crxjs/vite-plugin';
import pkg from './package.json';

export default defineManifest({
  manifest_version: 3,
  name: 'Dock',
  version: pkg.version,
  description: pkg.description,
  action: {
    default_popup: 'popup.html',
    default_title: 'Dock',
    default_icon: {
      '16': 'icons/icon-16.png',
      '32': 'icons/icon-32.png',
      '48': 'icons/icon-48.png',
      '128': 'icons/icon-128.png',
    },
  },
  icons: {
    '16': 'icons/icon-16.png',
    '48': 'icons/icon-48.png',
    '128': 'icons/icon-128.png',
  },
  options_ui: {
    page: 'dashboard.html',
    open_in_tab: true,
  },
  background: {
    service_worker: 'src/background/index.ts',
    type: 'module',
  },
  content_scripts: [
    {
      matches: ['<all_urls>'],
      js: ['src/content/index.ts'],
      run_at: 'document_idle',
      // 登录表单可能嵌在 iframe 里；background 会按 frameId 定向回填，
      // 避免用顶层页面的账号误填其他 iframe。
      all_frames: true,
    },
  ],
  commands: {
    'auto-fill-current': {
      suggested_key: {
        default: 'Ctrl+Shift+L',
        mac: 'Command+Shift+L',
      },
      description: 'Auto-fill credentials on current page',
    },
    _execute_action: {
      suggested_key: {
        default: 'Ctrl+Shift+K',
        mac: 'Command+Shift+K',
      },
    },
  },
  permissions: [
    'storage',
    'contextMenus',
    'tabs',
    'clipboardWrite',
    'clipboardRead',
    'notifications',
    'commands',
    'alarms',
  ],
  host_permissions: ['<all_urls>'],
});
