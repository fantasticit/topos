import { createDisposer } from '@topos/core';
import type { Projection, RunInterceptor } from '@topos/core/extension';
import { runInterceptorContribution } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import {
  capturePluginContributionGenerationSnapshot,
  createPluginContributionRegistry,
  materializePluginEventInterceptorGeneration,
} from '@/index.js';

const first = { id: '@fixture/first', version: '1.0.0', generation: 1 };
const second = { id: '@fixture/second', version: '1.0.0', generation: 1 };

function messageProjection(text: string): Projection {
  return { kind: 'message', role: 'system', content: [{ kind: 'text', text }] };
}

function manifestOf(
  plugin: typeof first,
  eventIds: readonly string[] = [],
  interceptors: readonly { readonly id: string; readonly order: number }[] = [],
) {
  return {
    id: plugin.id,
    version: plugin.version,
    protocol: { major: 1 as const, minor: 1 },
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      key: plugin.id,
      title: plugin.id,
      description: plugin.id,
      defaultEnabled: true,
      activation: 'next-run' as const,
      dependencies: [],
      requires: [],
      modelSlots: [],
    },
    declares: {
      tools: [],
      prompts: [],
      controls: [],
      surfaces: [],
      appActions: [],
      events: eventIds.map((id) => ({ id })),
      interceptors,
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    },
  };
}

async function activate(
  registry: ReturnType<typeof createPluginContributionRegistry>,
  plugin: typeof first,
  eventIds: readonly string[] = [],
  interceptors: readonly RunInterceptor[] = [],
) {
  registry.beginActivation(
    plugin,
    manifestOf(
      plugin,
      eventIds,
      interceptors.map(({ id, order }) => ({ id, order })),
    ),
  );
  await registry.completeActivation(plugin);
}

describe('事件与拦截器 generation 投影', () => {
  it('空 snapshot 返回不含 fallback 信号的真空闭集', () => {
    const projection = materializePluginEventInterceptorGeneration(
      capturePluginContributionGenerationSnapshot(undefined),
    );

    expect(projection).toEqual({ events: [], interceptors: [] });
  });

  it('从同一 frozen snapshot 物化 event declaration/projector 与 interceptor', async () => {
    const registry = createPluginContributionRegistry();
    const interceptor: RunInterceptor = { id: 'observe', order: 120, attach: () => undefined };
    await activate(registry, first, ['fixture.event'], [interceptor]);
    registry.register(first, 'event', 'fixture.event', {
      project: () => messageProjection('recorded'),
    });
    registry.register(
      first,
      'interceptor',
      interceptor.id,
      runInterceptorContribution(interceptor),
    );

    const projection = materializePluginEventInterceptorGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    );

    expect(projection.events).toHaveLength(1);
    expect(projection.events[0]).toMatchObject({
      id: 'fixture.event',
      pluginId: first.id,
      declaration: { id: 'fixture.event' },
    });
    expect(projection.events[0]?.project?.({ text: 'recorded' })).toEqual(
      messageProjection('recorded'),
    );
    expect(projection.interceptors.map(({ id }) => id)).toEqual(['observe']);
  });

  it('event projector 调用前后都校验 owner generation 与原 record', async () => {
    const registry = createPluginContributionRegistry();
    await activate(registry, first, ['fixture.event']);
    const before = vi.fn(() => messageProjection('recorded'));
    registry.register(first, 'event', 'fixture.event', { project: before });
    const old = materializePluginEventInterceptorGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    ).events[0]?.project;
    await registry.drain(first);

    expect(() => old?.({ content: 'recorded' })).toThrowError(
      expect.objectContaining({ code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT' }),
    );
    expect(before).not.toHaveBeenCalled();

    const next = { ...first, generation: 2 };
    await activate(registry, next, ['fixture.event']);
    const during = vi.fn(() => {
      void registry.drain(next);
      return messageProjection('recorded');
    });
    registry.register(next, 'event', 'fixture.event', { project: during });
    const current = materializePluginEventInterceptorGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    ).events[0]?.project;

    expect(() => current?.({ content: 'recorded' })).toThrowError(
      expect.objectContaining({ code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT' }),
    );
    expect(during).toHaveBeenCalledOnce();
  });

  it('interceptor attach 前后校验 generation，漂移时回收已附加资源', async () => {
    const registry = createPluginContributionRegistry();
    const attach = vi.fn(() => undefined);
    const interceptor: RunInterceptor = { id: 'observe', order: 120, attach };
    await activate(registry, first, [], [interceptor]);
    registry.register(
      first,
      'interceptor',
      interceptor.id,
      runInterceptorContribution(interceptor),
    );
    const old = materializePluginEventInterceptorGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    ).interceptors[0];
    await registry.drain(first);

    expect(() => old?.attach({} as never)).toThrowError(
      expect.objectContaining({ code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT' }),
    );
    expect(attach).not.toHaveBeenCalled();

    const next = { ...first, generation: 2 };
    let disposed = 0;
    const drifting: RunInterceptor = {
      id: 'observe',
      order: 120,
      attach() {
        void registry.drain(next);
        return createDisposer(() => {
          disposed += 1;
        });
      },
    };
    await activate(registry, next, [], [drifting]);
    registry.register(next, 'interceptor', drifting.id, runInterceptorContribution(drifting));
    const current = materializePluginEventInterceptorGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    ).interceptors[0];

    expect(() => current?.attach({} as never)).toThrowError(
      expect.objectContaining({ code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT' }),
    );
    expect(disposed).toBe(1);
  });

  it('同 generation 替换原 record 后旧 event 与 interceptor 回调均失效', async () => {
    const registry = createPluginContributionRegistry();
    const project = vi.fn(() => messageProjection('recorded'));
    const attach = vi.fn(() => undefined);
    const interceptor: RunInterceptor = { id: 'observe', order: 120, attach };
    await activate(registry, first, ['fixture.event'], [interceptor]);
    const revokeEvent = registry.register(first, 'event', 'fixture.event', { project });
    const revokeInterceptor = registry.register(
      first,
      'interceptor',
      interceptor.id,
      runInterceptorContribution(interceptor),
    );
    const projection = materializePluginEventInterceptorGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    );

    revokeEvent();
    revokeInterceptor();
    registry.register(first, 'event', 'fixture.event', { project: () => messageProjection('new') });
    registry.register(
      first,
      'interceptor',
      interceptor.id,
      runInterceptorContribution(interceptor),
    );

    expect(() => projection.events[0]?.project?.({ text: 'recorded' })).toThrowError(
      expect.objectContaining({ code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT' }),
    );
    expect(() => projection.interceptors[0]?.attach({} as never)).toThrowError(
      expect.objectContaining({ code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT' }),
    );
    expect(project).not.toHaveBeenCalled();
    expect(attach).not.toHaveBeenCalled();
  });

  it('event 与 interceptor 冲突均不依赖注册顺序', async () => {
    for (const owners of [
      [first, second],
      [second, first],
    ]) {
      const eventRegistry = createPluginContributionRegistry();
      for (const owner of owners) {
        await activate(eventRegistry, owner, ['same.event']);
        eventRegistry.register(owner, 'event', 'same.event', { project: () => undefined });
      }
      expect(() =>
        materializePluginEventInterceptorGeneration(
          capturePluginContributionGenerationSnapshot(eventRegistry),
        ),
      ).toThrow(`same.event：${first.id} 与 ${second.id}`);

      const interceptorRegistry = createPluginContributionRegistry();
      for (const owner of owners) {
        const interceptor: RunInterceptor = { id: 'same', order: 100, attach: () => undefined };
        await activate(interceptorRegistry, owner, [], [interceptor]);
        interceptorRegistry.register(
          owner,
          'interceptor',
          'same',
          runInterceptorContribution(interceptor),
        );
      }
      expect(() =>
        materializePluginEventInterceptorGeneration(
          capturePluginContributionGenerationSnapshot(interceptorRegistry),
        ),
      ).toThrow(`same：${first.id} 与 ${second.id}`);
    }
  });

  it('event projector 保留 fabricated-string 防线', async () => {
    const registry = createPluginContributionRegistry();
    await activate(registry, first, ['fixture.event']);
    registry.register(first, 'event', 'fixture.event', {
      project: () => messageProjection('fabricated'),
    });
    const project = materializePluginEventInterceptorGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    ).events[0]?.project;

    expect(project?.({ content: 'recorded' })).toBeUndefined();
  });

  it('events 按 id、interceptors 按 order/id 稳定排序', async () => {
    const registry = createPluginContributionRegistry();
    const later: RunInterceptor = { id: 'a-later', order: 200, attach: () => undefined };
    const earlier: RunInterceptor = { id: 'z-earlier', order: 100, attach: () => undefined };
    await activate(registry, first, ['z.event', 'a.event'], [later, earlier]);
    registry.register(first, 'event', 'z.event', { project: () => undefined });
    registry.register(first, 'event', 'a.event', { project: () => undefined });
    registry.register(first, 'interceptor', later.id, runInterceptorContribution(later));
    registry.register(first, 'interceptor', earlier.id, runInterceptorContribution(earlier));

    const projection = materializePluginEventInterceptorGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    );
    expect(projection.events.map(({ id }) => id)).toEqual(['a.event', 'z.event']);
    expect(projection.interceptors.map(({ id }) => id)).toEqual(['z-earlier', 'a-later']);
  });
});
