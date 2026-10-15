/**
 * **Wire**：会话检视分区槽与 iframe 主题订阅桥穿过真 Host 与 App 的平台代码。
 *
 * 合成插件（不携带任何官方插件语义）在清单里声明一个 conversation-inspector 分区与一个
 * 主题。链路：Host `plugin.list` → App 目录解析 → App 检视编排；界面一侧用真的
 * `@topos/plugin-ui-api` 客户端订阅，经 App 的端口绑定与主题桥、App 的主题客户端，打到
 * Host 的主题会话与插件贡献的 topic。停用（目录状态翻成 disabled）后分区按初稿撤下、
 * 进停用脚注，桥撤销后不再投递。
 *
 * React 那一半（标题行、失败卡、脚注按钮）由 App 包的 inspector-sections 与
 * inspector-section-wire 用例覆盖；验收包的 `@/` 指向宿主源码，渲染不了 App 组件。
 */
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { installPluginCatalog } from '@/plugin-catalog-rpc.js';
import { createPluginTopicSession } from '@/plugin-topic-session.js';
import { withHost } from '@host-test/support.js';
import { syntheticPluginCatalog } from '@host-test/synthetic-plugin.js';
import { catalogInspectorSurfaces, pluginCatalogRowsOf } from '@topos/app/plugin-catalog';
import { inspectorLayoutOf, inspectorSectionKey } from '@topos/app/inspector-sections-model';
import { bindSurfacePort, isChannelRequest, performChannelRequest } from '@topos/app/surface-port';
import { createSurfaceTopicBridge } from '@topos/app/surface-topics';
import { createPluginTopicClient } from '@topos/app/plugin-topic-client';
import { parseSurfacePlatformRequest, parseToposPluginManifest } from '@topos/plugin-contract';
import {
  topicContribution,
  type PluginIdentity,
  type PluginTopicEvent,
} from '@topos/plugin-node-api';
import { connectPluginSurface, type PluginSurfaceTopicMessage } from '@topos/plugin-ui-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

const OWNER: PluginIdentity = { id: '@fixture/section-owner', version: '0.0.1', generation: 1 };
const OTHER: PluginIdentity = { id: '@fixture/other-owner', version: '0.0.1', generation: 1 };
const TOPIC = 'fixture.updates';
const FOREIGN_TOPIC = 'fixture.foreign';

function manifestOf(id: string, topics: readonly string[], surfaces: readonly unknown[]) {
  return parseToposPluginManifest(
    JSON.stringify({
      name: id,
      version: '0.0.1',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: id.replace(/\W/gu, '-'),
          title: id,
          description: '会话检视分区合成夹具。',
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          topics,
          surfaces,
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      },
    }),
  );
}

const OWNER_MANIFEST = manifestOf(
  OWNER.id,
  [TOPIC],
  [
    {
      id: 'fixture-section',
      title: '夹具分区',
      icon: 'list',
      slot: 'conversation-inspector',
      layout: 'inline',
      entry: 'dist/section.html',
      lifecycle: 'runtime',
      order: 150,
      visibleWhen: 'when-active',
    },
  ],
);
const OTHER_MANIFEST = manifestOf(OTHER.id, [FOREIGN_TOPIC], []);

/** 插件一侧的主题：测试按需推事件。 */
function pushableTopic() {
  const waiting: Array<(event: PluginTopicEvent) => void> = [];
  const queued: PluginTopicEvent[] = [];
  let next = 1;
  return {
    push(payload: unknown) {
      const event = { cursor: `c${String(next++)}`, payload };
      const resolve = waiting.shift();
      if (resolve === undefined) {
        queued.push(event);
      } else {
        resolve(event);
      }
    },
    contribution: topicContribution((_context, request) => ({
      [Symbol.asyncIterator]: () => ({
        next: () =>
          new Promise<IteratorResult<PluginTopicEvent>>((resolve) => {
            const ready = queued.shift();
            if (ready !== undefined) {
              resolve({ value: ready, done: false });
              return;
            }
            waiting.push((value) => resolve({ value, done: false }));
            request.signal.addEventListener('abort', () =>
              resolve({ value: undefined, done: true }),
            );
          }),
        return: () => Promise.resolve({ value: undefined, done: true }),
      }),
    })),
  };
}

class TestPort {
  onmessage: ((event: MessageEvent) => void) | null = null;
  peer?: TestPort;
  postMessage(data: unknown): void {
    queueMicrotask(() => this.peer?.onmessage?.({ data } as MessageEvent));
  }
  start(): void {}
  close(): void {
    this.onmessage = null;
  }
}

async function catalogOf(host: ToposHost) {
  const response = (await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method: 'plugin.list',
    params: {},
  })) as { result?: unknown };
  return pluginCatalogRowsOf(response.result);
}

async function until(predicate: () => boolean): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 5_000) {
      throw new Error('等待条件超时');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/**
 * App 一侧：宿主主题客户端接 Host 主题会话；检视分区的端口绑定与主题桥身份取目录分区所属插件。
 * 界面一侧：真的 ui-api 客户端，握手经替身父窗口拿到独占端口。
 */
async function mountSection(host: ToposHost) {
  const session = createPluginTopicSession(host, (frame) => {
    client.handle(JSON.parse(JSON.stringify(frame)));
  });
  const client = createPluginTopicClient((body) => {
    session.handle(JSON.parse(JSON.stringify(body)));
  });
  const [surface] = catalogInspectorSurfaces(await catalogOf(host));
  if (surface === undefined) {
    throw new Error('目录里没有检视分区。');
  }
  const appPort = new TestPort();
  const surfacePort = new TestPort();
  appPort.peer = surfacePort;
  surfacePort.peer = appPort;
  const reports: unknown[] = [];
  const topics = createSurfaceTopicBridge({
    pluginId: surface.pluginId,
    topics: surface.topics,
    source: () => ({ openPluginTopic: (request) => client.open(request) }),
    post: (push) => appPort.postMessage(push),
  });
  const dispose = bindSurfacePort(
    appPort as unknown as MessagePort,
    async (request) => {
      const parsed = parseSurfacePlatformRequest(request.capability, request.input);
      if (parsed === null || !isChannelRequest(parsed)) {
        throw new Error('夹具只演主题与摘要。');
      }
      return performChannelRequest({ topics, report: (summary) => reports.push(summary) }, parsed);
    },
    () => topics.dispose(),
  );
  let listener: ((event: MessageEvent) => void) | undefined;
  const parent = {
    postMessage() {
      queueMicrotask(() =>
        listener?.({
          source: parent,
          data: { kind: 'topos.surface.connected', surfaceId: surface.id, generation: 1 },
          ports: [surfacePort],
        } as unknown as MessageEvent),
      );
    },
  };
  let ids = 0;
  const surfaceClient = await connectPluginSurface(surface.id, {
    href: 'http://127.0.0.1/plugin-surface/opaque/dist/section.html?nonce=n&generation=1',
    parent,
    addMessageListener: (next) => {
      listener = next;
    },
    removeMessageListener: () => {
      listener = undefined;
    },
    randomId: () => `id-${String((ids += 1))}`,
  });
  return {
    surface,
    reports,
    surfaceClient,
    async close() {
      surfaceClient.close();
      dispose();
      client.disconnect();
      await session.close();
    },
    unmount: dispose,
  };
}

describe('会话检视分区槽 × 主题订阅桥：真 Host + App 平台代码', () => {
  it('合成插件的分区与主题不改 App 即进入检视列，事件经桥投到界面', async () => {
    const registry = createPluginContributionRegistry();
    const owned = pushableTopic();
    const foreign = pushableTopic();
    registry.register(OWNER, 'topic', TOPIC, owned.contribution);
    registry.register(OTHER, 'topic', FOREIGN_TOPIC, foreign.contribution);

    await withHost(
      async (host) => {
        const mounted = await mountSection(host);
        expect(mounted.surface).toMatchObject({
          pluginId: OWNER.id,
          slot: 'conversation-inspector',
          order: 150,
          visibleWhen: 'when-active',
          topics: [TOPIC],
        });

        const messages: PluginSurfaceTopicMessage[] = [];
        const errors: Error[] = [];
        mounted.surfaceClient.subscribe(
          TOPIC,
          (message) => messages.push(message),
          () => undefined,
        );
        // 别的插件的主题：即便宿主里确有其主，也不能借道订阅。
        mounted.surfaceClient.subscribe(
          FOREIGN_TOPIC,
          () => messages.push({ seq: -1, payload: 'leak' }),
          () => undefined,
          (error) => errors.push(error),
        );
        await until(() => errors.length === 1);
        await mounted.surfaceClient.report({ active: true, count: 1, height: 64 });

        owned.push({ n: 1 });
        foreign.push({ n: 'foreign' });
        owned.push({ n: 2 });
        await until(() => messages.length === 2);

        expect(messages).toEqual([
          { seq: 1, payload: { n: 1 } },
          { seq: 2, payload: { n: 2 } },
        ]);
        const key = inspectorSectionKey(mounted.surface);
        const layout = inspectorLayoutOf({
          surfaces: [mounted.surface],
          statuses: new Map([[key, { phase: 'ready', active: true, count: 1 }]]),
          natives: [{ key: 'tasks', order: 100 }],
          seen: new Map(),
        });
        expect(layout.entries).toEqual([
          { kind: 'native', key: 'tasks' },
          expect.objectContaining({ kind: 'section', key, visible: true }),
        ]);
        expect(mounted.reports).toEqual([{ active: true, count: 1, height: 64 }]);
        await mounted.close();
      },
      {
        pluginCatalog: syntheticPluginCatalog([OWNER_MANIFEST, OTHER_MANIFEST]),
        pluginContributions: registry,
      },
    );
  });

  it('停用后分区撤下进停用脚注，界面撤销后的事件不再投递，新订阅被宿主拒绝', async () => {
    const registry = createPluginContributionRegistry();
    const owned = pushableTopic();
    registry.register(OWNER, 'topic', TOPIC, owned.contribution);
    const catalog = syntheticPluginCatalog([OWNER_MANIFEST]);

    await withHost(
      async (host) => {
        const mounted = await mountSection(host);
        const messages: PluginSurfaceTopicMessage[] = [];
        mounted.surfaceClient.subscribe(
          TOPIC,
          (message) => messages.push(message),
          () => undefined,
        );
        owned.push({ n: 1 });
        await until(() => messages.length === 1);
        const key = inspectorSectionKey(mounted.surface);
        const seen = new Map([[key, mounted.surface.title]]);

        installPluginCatalog(
          host,
          catalog.map((entry) => ({ ...entry, state: 'disabled' as const })),
        );
        const disabled = catalogInspectorSurfaces(await catalogOf(host));
        const layout = inspectorLayoutOf({
          surfaces: disabled,
          statuses: new Map(),
          natives: [],
          seen,
        });
        expect(layout.entries).toEqual([]);
        expect(layout.disabledTitles).toEqual(['夹具分区']);

        // 检视列按新目录卸下分区：端口与主题桥一并撤销。
        mounted.unmount();
        owned.push({ n: 2 });
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(messages).toEqual([{ seq: 1, payload: { n: 1 } }]);

        // 停用插件的主题：宿主一侧同样拒绝重新订阅（双重 fail-closed）。
        const again = await mountSection(host);
        const errors: Error[] = [];
        again.surfaceClient.subscribe(
          TOPIC,
          () => undefined,
          () => undefined,
          (error) => errors.push(error),
        );
        await until(() => errors.length === 1);
        await again.close();
        await mounted.close();
      },
      { pluginCatalog: catalog, pluginContributions: registry },
    );
  });
});
