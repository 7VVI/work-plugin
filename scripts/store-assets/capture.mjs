#!/usr/bin/env node
/**
 * 用真实浏览器加载 dist/ 里的扩展，采集商店素材所需的原始界面截图。
 *
 * 用法：node scripts/store-assets/capture.mjs
 * 产物：store-assets/raw/*.png（1280x720，DPR=1）
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIST = path.join(ROOT, 'dist');
const OUT = path.join(ROOT, 'store-assets', 'raw');
const VIEWPORT = { width: 1280, height: 720 };
const PORT = 9527;

const BROWSERS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findBrowser() {
  for (const candidate of BROWSERS) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('未找到 Chrome/Edge，可通过 CHROME_PATH 环境变量指定');
}

async function fetchJson(url, attempts = 80) {
  for (let i = 0; i < attempts; i++) {
    try {
      const response = await fetch(url);
      if (response.ok) return await response.json();
    } catch {
      /* 浏览器还没起来 */
    }
    await sleep(250);
  }
  throw new Error(`请求失败：${url}`);
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 0;
    this.pending = new Map();
    this.events = [];
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(JSON.stringify(message.error)));
        else resolve(message.result);
      } else if (message.method) {
        this.events.push(message);
      }
    };
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? JSON.stringify(result.exceptionDetails));
    }
    return result.result.value;
  }

  async waitFor(expression, timeoutMs = 15000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (await this.evaluate(expression)) return true;
      await sleep(150);
    }
    return false;
  }

  async screenshot(filePath) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
    console.log('saved', path.relative(ROOT, filePath));
  }
}

async function connectPage(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  const cdp = new Cdp(ws);
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  return { ws, cdp };
}

async function findDockExtensionId() {
  const targets = await fetchJson(`http://127.0.0.1:${PORT}/json/list`);
  for (const target of targets.filter((item) => item.type === 'service_worker')) {
    const id = target.url.match(/^chrome-extension:\/\/([a-z]+)\//)?.[1];
    if (!id) continue;
    try {
      const name = await evaluateOnTarget(target.webSocketDebuggerUrl, 'chrome.runtime.getManifest().name');
      if (name === 'Dock') return id;
    } catch {
      /* 其他扩展的 worker 可能拒绝求值 */
    }
  }
  throw new Error('未找到已加载的 Dock 扩展');
}

async function evaluateOnTarget(wsUrl, expression) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  const result = await new Promise((resolve, reject) => {
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id !== 1) return;
      if (message.error) reject(new Error(JSON.stringify(message.error)));
      else resolve(message.result);
    };
    ws.send(JSON.stringify({
      id: 1,
      method: 'Runtime.evaluate',
      params: { expression, returnByValue: true, awaitPromise: true },
    }));
  });
  ws.close();
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}

const LOGIN_HTML = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>订货平台登录</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
         background: linear-gradient(150deg, #f1f6fc 0%, #dde9f9 48%, #eef4fb 100%);
         font-family: "Microsoft YaHei", "PingFang SC", sans-serif; }
  .card { width: 496px; padding: 52px 52px 40px; background: #fff; border-radius: 16px;
          box-shadow: 0 24px 60px rgba(30, 64, 120, .14), 0 2px 6px rgba(30, 64, 120, .06); }
  .brand { display: flex; align-items: center; justify-content: center; gap: 14px; margin-bottom: 40px; }
  .logo { width: 56px; height: 56px; border-radius: 14px; background: linear-gradient(135deg, #1d4ed8, #38bdf8); }
  h1 { margin: 0; font-size: 28px; letter-spacing: 6px; color: #334155; font-weight: 600; }
  .field { margin-bottom: 18px; }
  input { width: 100%; height: 48px; padding: 0 14px; border: 1px solid #d6dee8; border-radius: 8px;
          font-size: 15px; color: #334155; outline: none; }
  input:focus { border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37, 99, 235, .12); }
  button { width: 100%; height: 48px; margin-top: 10px; border: 0; border-radius: 8px;
           background: #2563eb; color: #fff; font-size: 16px; cursor: pointer; }
  .row { display: flex; justify-content: space-between; margin-top: 18px; font-size: 12.5px; color: #64748b; }
</style></head>
<body>
  <div class="card">
    <div class="brand"><span class="logo"></span><h1>订货平台</h1></div>
    <form onsubmit="return false">
      <div class="field"><input id="user" type="text" placeholder="请输入用户名" autocomplete="off"></div>
      <div class="field"><input id="pwd" type="password" placeholder="请输入密码" autocomplete="off"></div>
      <div class="field"><input id="code" type="text" placeholder="请输入验证码" autocomplete="off"></div>
      <button type="submit">登 录</button>
      <div class="row"><span>记住用户名密码</span><span>忘记密码？</span></div>
    </form>
  </div>
</body></html>`;

const SEED_SCRIPT = (origin) => `(async () => {
  const now = Date.now();
  const day = 86400000;
  const enc = (value) => ({ __encrypted: false, value });
  const openDb = () => new Promise((resolve, reject) => {
    const req = indexedDB.open('NavPortalDB');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  const db = await openDb();
  const stores = ['groups', 'systems', 'accounts', 'servers', 'middlewares', 'configProjects', 'configDefs', 'noteBooks', 'notes', 'tags', 'systemTags'];
  const tx = db.transaction(stores, 'readwrite');
  for (const name of stores) tx.objectStore(name).clear();

  const put = (store, rows) => {
    const target = tx.objectStore(store);
    for (const row of rows) {
      if (target.keyPath) target.put(row);
      else target.put(row, row.id);
    }
  };

  const groups = [
    { id: 'g-sys-biz', entityType: 'system', name: '业务平台', color: '#3b82f6', sortOrder: 0, createdAt: now, updatedAt: now },
    { id: 'g-sys-data', entityType: 'system', name: '数据平台', color: '#8b5cf6', sortOrder: 1, createdAt: now, updatedAt: now },
    { id: 'g-srv-prod', entityType: 'server', name: '生产集群', color: '#ef4444', sortOrder: 0, createdAt: now, updatedAt: now },
    { id: 'g-srv-test', entityType: 'server', name: '测试集群', color: '#10b981', sortOrder: 1, createdAt: now, updatedAt: now },
    { id: 'g-mw-db', entityType: 'middleware', name: '数据库', color: '#f59e0b', sortOrder: 0, createdAt: now, updatedAt: now },
    { id: 'g-mw-cache', entityType: 'middleware', name: '缓存与消息', color: '#06b6d4', sortOrder: 1, createdAt: now, updatedAt: now },
  ];

  const systemRows = [
    ['sys-order', '订货平台', 'https://order.example.com', 'production', 'fa-solid fa-cart-shopping', '#2563eb', 'g-sys-biz', 0, true],
    ['sys-ag', '农机管理后台', 'https://ag.example.com', 'production', 'fa-solid fa-tractor', '#0ea5e9', 'g-sys-biz', 1, true],
    ['sys-pay', '支付网关控制台', 'https://pay.example.com', 'production', 'fa-solid fa-credit-card', '#7c3aed', 'g-sys-biz', 2, false],
    ['sys-crm', '客户中心', 'https://crm.example.com', 'staging', 'fa-solid fa-users', '#db2777', 'g-sys-biz', 3, false],
    ['sys-monitor', '运维监控台', 'https://monitor.example.com', 'production', 'fa-solid fa-chart-line', '#059669', 'g-sys-data', 4, true],
    ['sys-open', '数据开放平台', 'https://open.example.com', 'production', 'fa-solid fa-code', '#0891b2', 'g-sys-data', 5, false],
    ['sys-bi', '报表与 BI', 'https://bi.example.com', 'development', 'fa-solid fa-chart-pie', '#ea580c', 'g-sys-data', 6, false],
    ['sys-wiki', '内部知识库', 'https://wiki.example.com', 'production', 'fa-solid fa-book', '#4f46e5', 'g-sys-data', 7, false],
  ].map(([id, name, url, environment, icon, iconColor, groupId, sort, favorite], index) => ({
    id, name, url, environment, icon, iconColor, groupId, sort, favorite,
    remark: index === 0 ? '订单与库存主系统' : '',
    createdAt: now - (9 - index) * day, updatedAt: now - index * 3600000,
  }));

  const accountRows = [];
  const accountSeed = [
    ['sys-order', 'admin', 'admin', '超管账号', true],
    ['sys-order', 'ops', '运营专员', false],
    ['sys-order', 'readonly', '只读账号', false],
    ['sys-ag', 'admin', '管理员', true],
    ['sys-pay', 'finance', '财务', true],
    ['sys-monitor', 'grafana', '只读', true],
    ['sys-open', 'api-bot', '接口专用', true],
    ['sys-bi', 'analyst', '分析师', true],
    ['sys-wiki', 'editor', '编辑', true],
  ].map((item, index) => {
    const [systemId, username, role, , isDefault] = item;
    return {
      id: 'acc-' + index,
      systemId,
      role,
      username,
      password: enc('demo-password-' + index),
      isDefault,
      createdAt: now - index * 60000,
      updatedAt: now - index * 60000,
    };
  });
  accountRows.push(...accountSeed);

  const serverRows = [
    ['srv-1', 'prod-order-01', '10.20.1.11', 22, 'deploy', 'production', 'online', '订单服务', 'g-srv-prod', true],
    ['srv-2', 'prod-order-02', '10.20.1.12', 22, 'deploy', 'production', 'online', '订单服务', 'g-srv-prod', false],
    ['srv-3', 'prod-gateway', '10.20.1.21', 22, 'ops', 'production', 'warn', '网关 / Nginx', 'g-srv-prod', true],
    ['srv-4', 'prod-db-master', '10.20.2.10', 22, 'dba', 'production', 'online', 'MySQL 主库', 'g-srv-prod', false],
    ['srv-5', 'prod-mq-01', '10.20.2.31', 22, 'ops', 'production', 'online', 'RabbitMQ', 'g-srv-prod', false],
    ['srv-6', 'test-order-01', '10.30.1.11', 22, 'deploy', 'test', 'online', '测试环境', 'g-srv-test', false],
    ['srv-7', 'test-gateway', '10.30.1.21', 22, 'ops', 'test', 'offline', '测试网关', 'g-srv-test', false],
    ['srv-8', 'dev-sandbox', '10.40.1.5', 22, 'dev', 'development', 'online', '开发沙箱', 'g-srv-test', false],
  ].map(([id, name, ip, sshPort, username, environment, status, purpose, groupId, favorite], index) => ({
    id, name, ip, sshPort, username, environment, status, purpose, groupId, favorite,
    password: enc('ssh-demo-' + index),
    createdAt: now - (8 - index) * day, updatedAt: now - index * 1800000,
    sortOrder: index,
  }));

  const middlewareRows = [
    ['mw-1', 'mysql', '订单主库', '10.20.2.10', 3306, 'order_db', 'root', '8.0.36', 'g-mw-db', 'production'],
    ['mw-2', 'redis', '订单缓存', '10.20.2.20', 6379, '0', '', '7.2.4', 'g-mw-cache', 'production'],
    ['mw-3', 'rabbitmq', '订单消息队列', '10.20.2.31', 5672, '/order', 'mqadmin', '3.13', 'g-mw-cache', 'production'],
    ['mw-4', 'postgresql', '数据仓库', '10.20.3.10', 5432, 'dw', 'postgres', '16.2', 'g-mw-db', 'production'],
    ['mw-5', 'elasticsearch', '日志检索', '10.20.3.21', 9200, '', 'elastic', '8.13', 'g-mw-cache', 'test'],
    ['mw-6', 'nacos', '注册中心', '10.20.1.31', 8848, '', 'nacos', '2.3.2', 'g-mw-cache', 'production'],
    ['mw-7', 'minio', '对象存储', '10.20.3.31', 9000, 'dock-assets', 'minioadmin', '2024.06', 'g-mw-db', 'staging'],
  ].map(([id, type, name, host, port, database, username, version, groupId, environment], index) => ({
    id, type, name, host, port, database, username, version, groupId,
    extra: { environment },
    password: enc('mw-demo-' + index),
    favorite: index < 3,
    createdAt: now - (7 - index) * day, updatedAt: now - index * 1200000,
    sortOrder: index,
  }));

  const projects = [
    { id: 'cp-order', name: '订货平台', sortOrder: 0, createdAt: now, updatedAt: now },
    { id: 'cp-data', name: '数据平台', sortOrder: 1, createdAt: now, updatedAt: now },
  ];
  const defs = [
    {
      id: 'cd-1', projectId: 'cp-order', name: '生产环境', environment: 'production', sortOrder: 0,
      createdAt: now, updatedAt: now,
      fields: [
        { key: 'API_BASE', label: '接口地址', value: 'https://api.example.com/v1' },
        { key: 'APP_KEY', label: 'AppKey', value: 'dock_prod_9f3c' },
        { key: 'MQ_HOST', label: '消息队列', value: '10.20.2.31:5672' },
        { key: 'TIMEOUT', label: '超时(ms)', value: '8000' },
      ],
    },
    {
      id: 'cd-2', projectId: 'cp-order', name: '测试环境', environment: 'test', sortOrder: 1,
      createdAt: now, updatedAt: now,
      fields: [
        { key: 'API_BASE', label: '接口地址', value: 'https://api-test.example.com/v1' },
        { key: 'APP_KEY', label: 'AppKey', value: 'dock_test_1a2b' },
        { key: 'TIMEOUT', label: '超时(ms)', value: '15000' },
      ],
    },
    {
      id: 'cd-3', projectId: 'cp-data', name: '报表服务', environment: 'production', sortOrder: 0,
      createdAt: now, updatedAt: now,
      fields: [
        { key: 'PG_HOST', label: '数仓地址', value: '10.20.3.10:5432' },
        { key: 'PG_DB', label: '数据库', value: 'dw' },
        { key: 'ES_NODES', label: 'ES 节点', value: '10.20.3.21:9200' },
      ],
    },
  ];

  const noteBooks = [
    { id: 'nb-ops', name: '运维手册', sortOrder: 0, createdAt: now, updatedAt: now },
    { id: 'nb-onboard', name: '新人指引', sortOrder: 1, createdAt: now, updatedAt: now },
  ];
  const notes = [
    {
      id: 'note-1', notebookId: 'nb-ops', title: '发布流程与回滚', sortOrder: 0, createdAt: now, updatedAt: now,
      content: '# 发布流程\\n\\n1. 在测试环境验证通过后打 tag\\n2. 生产发布窗口：工作日 10:00 - 17:00\\n3. 发布后观察 15 分钟核心指标\\n\\n## 回滚\\n\\n- 应用层：切换到上一个镜像版本\\n- 数据库：使用迁移脚本的 down 分支\\n',
    },
    {
      id: 'note-2', notebookId: 'nb-ops', title: '常见故障排查', sortOrder: 1, createdAt: now, updatedAt: now,
      content: '# 常见故障\\n\\n- 订单延迟：先看消息队列堆积\\n- 登录失败：检查 Redis 会话与网关日志\\n- 接口 502：确认后端实例健康检查\\n',
    },
    {
      id: 'note-3', notebookId: 'nb-onboard', title: '环境与账号说明', sortOrder: 0, createdAt: now, updatedAt: now,
      content: '# 环境说明\\n\\n| 环境 | 地址 |\\n| --- | --- |\\n| 生产 | order.example.com |\\n| 测试 | order-test.example.com |\\n',
    },
  ];

  const tags = [
    { id: 'tag-1', name: '核心', color: '#ef4444', createdAt: now, updatedAt: now },
    { id: 'tag-2', name: '外部对接', color: '#0891b2', createdAt: now, updatedAt: now },
  ];
  const systemTags = [
    { systemId: 'sys-order', tagId: 'tag-1' },
    { systemId: 'sys-pay', tagId: 'tag-1' },
    { systemId: 'sys-open', tagId: 'tag-2' },
  ];

  put('groups', groups);
  put('systems', systemRows);
  put('accounts', accountRows);
  put('servers', serverRows);
  put('middlewares', middlewareRows);
  put('configProjects', projects);
  put('configDefs', defs);
  put('noteBooks', noteBooks);
  put('notes', notes);
  put('tags', tags);
  put('systemTags', systemTags);

  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });

  // 截图用：固定网络视图 / 亮色主题
  localStorage.setItem('dock-v3-system-view', 'card');
  return { origin: ${JSON.stringify(origin)}, systems: systemRows.length };
})()`;

async function main() {
  if (!fs.existsSync(path.join(DIST, 'manifest.json'))) {
    throw new Error('dist/manifest.json 不存在，请先执行 npm run build');
  }
  fs.mkdirSync(OUT, { recursive: true });

  const loginServer = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(LOGIN_HTML);
  });
  await new Promise((resolve) => loginServer.listen(0, '127.0.0.1', resolve));
  const loginPort = loginServer.address().port;

  const profile = path.join(os.tmpdir(), `dock-store-${Date.now()}`);
  const browserPath = process.env.CHROME_PATH || findBrowser();
  const browser = spawn(browserPath, [
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    '--window-position=-32000,-32000',
    `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${PORT}`,
    `--disable-extensions-except=${DIST}`,
    `--load-extension=${DIST}`,
    'about:blank',
  ], { stdio: 'ignore' });

  let ws;
  try {
    await fetchJson(`http://127.0.0.1:${PORT}/json/version`);
    await sleep(1500);
    const extensionId = await findDockExtensionId();
    console.log('extension', extensionId);

    const targets = await fetchJson(`http://127.0.0.1:${PORT}/json/list`);
    const blank = targets.find((target) => target.type === 'page');
    if (!blank) throw new Error('没有可用的页面目标');
    ({ ws } = await connectPage(blank.webSocketDebuggerUrl));
    const cdp = new Cdp(ws);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: VIEWPORT.width,
      height: VIEWPORT.height,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const dashboard = `chrome-extension://${extensionId}/dashboard.html`;
    await cdp.send('Page.navigate', { url: `${dashboard}#/systems` });
    await sleep(2500);
    console.log('seed', await cdp.evaluate(SEED_SCRIPT('dashboard')));
    await cdp.send('Page.reload');
    await sleep(2500);

    const shots = [
      ['01-systems', '/systems'],
      ['02-servers', '/servers'],
      ['03-middlewares', '/middlewares'],
      ['04-configs', '/configs'],
      ['05-notes', '/notes'],
    ];

    for (const [name, route] of shots) {
      await cdp.evaluate(`location.hash = '#${route}'`);
      await sleep(1600);
      if (name === '05-notes') {
        // 笔记页默认是空态：展开第一个笔记本并打开第一篇笔记
        await cdp.evaluate(`(async () => {
          document.querySelector('.book-row')?.click();
          await new Promise((r) => setTimeout(r, 500));
          document.querySelector('.note-list .note-row')?.click();
          await new Promise((r) => setTimeout(r, 1200));
          return true;
        })()`);
      }
      await cdp.screenshot(path.join(OUT, `${name}.png`));
    }

    // 登录页 + 账号选择面板：先补一个与本地演示登录页匹配的系统
    await cdp.evaluate(`(async () => {
      const now = Date.now();
      const enc = (value) => ({ __encrypted: false, value });
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('NavPortalDB');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const tx = db.transaction(['systems', 'accounts'], 'readwrite');
      tx.objectStore('systems').put({
        id: 'sys-demo-local', name: '订货平台', url: ${JSON.stringify(`http://127.0.0.1:${loginPort}/login`)},
        environment: 'production', icon: 'fa-solid fa-cart-shopping', iconColor: '#2563eb',
        favorite: true, sort: 0, remark: '演示环境', createdAt: now, updatedAt: now,
      });
      const accounts = [
        ['acc-demo-1', 'zhangwenzong', '管理员', true],
        ['acc-demo-2', 'ops-admin', '运营', false],
        ['acc-demo-3', 'guest', '只读', false],
      ];
      accounts.forEach(([id, username, role, isDefault], index) => {
        tx.objectStore('accounts').put({
          id, systemId: 'sys-demo-local', role, username,
          password: enc('demo-' + index), isDefault,
          createdAt: now - index * 1000, updatedAt: now - index * 1000,
        });
      });
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      return true;
    })()`);

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${loginPort}/login` });
    await sleep(2200);
    const panelReady = await cdp.waitFor(
      `!!document.getElementById('dock-account-picker-host')?.shadowRoot?.querySelector('.item')`,
    );
    console.log('autofill panel', panelReady ? 'ready' : 'missing');
    await cdp.screenshot(path.join(OUT, '06-autofill.png'));

    // 记录面板精确坐标，供宣传图裁切复用
    const panelRect = await cdp.evaluate(`(() => {
      const host = document.getElementById('dock-account-picker-host');
      const panel = host?.shadowRoot?.querySelector('.panel');
      if (!panel) return null;
      const r = panel.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    })()`);
    if (panelRect) {
      fs.writeFileSync(path.join(OUT, 'panel-rect.json'), JSON.stringify(panelRect, null, 2));
      console.log('panel rect', JSON.stringify(panelRect));
    }

    // 商店图标：把 icon.svg 裁到圆角矩形本身、去掉外阴影，导出 512px 透明底图
    const svg = fs
      .readFileSync(path.join(ROOT, 'public', 'icons', 'icon.svg'), 'utf8')
      .replace('viewBox="0 0 512 512"', 'viewBox="32 32 448 448"')
      .replace(/\s+filter="url\(#shadow\)"/, '');
    const iconHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
      html, body { margin: 0; background: transparent; }
      svg { display: block; width: 512px; height: 512px; }
    </style></head><body>${svg}</body></html>`;
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 512,
      height: 512,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send('Page.navigate', { url: `data:text/html;charset=utf-8,${encodeURIComponent(iconHtml)}` });
    await sleep(900);
    const iconShot = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      omitBackground: true,
      clip: { x: 0, y: 0, width: 512, height: 512, scale: 1 },
    });
    fs.writeFileSync(path.join(OUT, 'icon-512.png'), Buffer.from(iconShot.data, 'base64'));
    console.log('saved', path.relative(ROOT, path.join(OUT, 'icon-512.png')));
  } finally {
    try { ws?.close(); } catch { /* ignore */ }
    browser.kill();
    loginServer.close();
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
