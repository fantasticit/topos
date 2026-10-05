/**
 * **首屏时序的量具。**
 *
 * 这一页不是给人看的界面，是给 `first-paint.browser.test.ts` 逐帧读根节点背景用的
 * 靶子：它按 `main.tsx` 的那份清单加载同一批样式、挂同一个 `App`，唯一的替换是把
 * 宿主换成一条**慢的假桥**——真桥几十毫秒就回话，而要量的恰恰是"回话之前这几帧
 * 长什么样"。延迟由查询串给（`?delay=`），默认 400 毫秒。
 *
 * **它的 `<head>` 必须与 `index.html` 逐字相同**（首屏预涂那一段就写在那里），
 * 否则量的就不是真页面了。看住这件事的是 `first-paint-html.test.ts`。
 */
import { createRoot } from 'react-dom/client';

import 'antd/dist/reset.css';
import { App } from '@/app/App.js';
import type { AgentEnvelope } from '@/platform/host/contracts/client-envelope.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import '@/shared/theme/native-chrome.css';
import '@/shared/ui/markdown.css';

const query = new URLSearchParams(location.search);
const delayMs = Number.parseInt(query.get('delay') ?? '', 10);
const delay = Number.isNaN(delayMs) ? 400 : delayMs;
const scheme = query.get('scheme') === 'light' ? 'light' : 'dark';
const wanted = Number.parseInt(query.get('sessions') ?? '', 10);
const SESSIONS = Array.from({ length: Number.isNaN(wanted) ? 0 : wanted }, (_unused, at) => ({
  sessionId: `s${String(at)}`,
  workspaceId: 'main',
  phase: 'idle',
  pendingRequests: [],
  createdAt: Date.now() - at * 60_000,
  title: `示例任务 ${String(at + 1)}`,
}));

function later<T>(value: T): Promise<T> {
  return new Promise((resolve) => {
    setTimeout(() => {
      resolve(value);
    }, delay);
  });
}

const CAPABILITIES = [
  { id: 'reviewer', packageName: '@fixture/reviewer' },
  { id: 'reader', packageName: '@fixture/reader' },
  { id: 'scheduler', packageName: '@fixture/scheduler' },
].map((capability) => ({ ...capability, enabled: true, selfEnabled: true }));

const PLUGINS = [
  ...[
    { id: '@fixture/reviewer', route: 'reviewer', title: '审阅管理', icon: 'users-three' },
    { id: '@fixture/reader', route: 'reader', title: '资料阅读', icon: 'book-open' },
    { id: '@fixture/scheduler', route: 'planner', title: '计划管理', icon: 'clipboard-text' },
  ].map((plugin) => ({
    id: plugin.id,
    version: '1.0.0',
    digest: `sha256:${plugin.route}`,
    source: 'bundled',
    state: 'active',
    capability: { title: plugin.title, description: plugin.title, icon: null },
    controls: [],
    surfaces: [
      {
        id: plugin.route,
        title: plugin.title,
        icon: plugin.icon,
        slot: 'route',
        layout: 'page',
        lifecycle: 'runtime',
      },
    ],
  })),
  {
    id: '@fixture/desktop-pet',
    version: '1.0.0',
    digest: 'sha256:desktop-pet',
    source: 'bundled',
    state: 'active',
    capability: { title: '桌面伙伴', description: '桌面伙伴', icon: null },
    controls: ['desktop-pet.pets.list'],
    surfaces: [],
  },
];

const bridge: HostBridge = {
  async call(method, params) {
    if (method === 'desktop.settings') {
      // 带上称呼：不带的话引导页会盖住整屏，而这一页要量的是外壳自己。
      return later({ appearance: { scheme }, displayName: '示例用户' });
    }
    if (method === 'capability.list') {
      return later(CAPABILITIES);
    }
    if (method === 'plugin.list') {
      return later(PLUGINS);
    }
    if (method === 'plugin.call') {
      const call = params as Readonly<Record<string, unknown>> | undefined;
      if (call?.pluginId !== '@fixture/desktop-pet' || call.method !== 'desktop-pet.pets.list') {
        throw new Error('首屏夹具收到了未声明的插件控制调用。');
      }
      return later([]);
    }
    if (method === 'workspace.list') {
      return later([{ id: 'main', name: '示例工作区' }]);
    }
    if (method === 'session.list' || method === 'session.list-all') {
      return later(SESSIONS);
    }
    if (method === 'model.list') {
      // 给一份模型：没有的话引导页会停在「配置模型」那一屏，把整个外壳盖住。
      return later({
        currentId: 'm1',
        channels: [],
        profiles: [
          {
            id: 'm1',
            channelId: 'c1',
            channelDisplayName: '示例渠道',
            displayName: '示例模型',
            remoteModelId: 'demo',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { purpose: 'chat' },
            references: [],
            available: true,
          },
        ],
      });
    }
    return later({});
  },
  attach() {
    return undefined;
  },
  subscribe(_listener: (envelope: AgentEnvelope) => void) {
    return () => undefined;
  },
  close() {
    return undefined;
  },
  closed: new Promise<void>(() => undefined),
};

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(<App bridge={bridge} />);
}
