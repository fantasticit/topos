import { parseUnattendedPreapproval, type InputRequest, type InputResponder } from '@topos/core';
import { runContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { describe, expect, it, vi } from 'vitest';

import { deferPluginRunPreparation, stopPluginRunPreparations } from '@/plugin-run-preparation.js';
import type { RunSubmit } from '@/types.js';

import { openWorkspace, withHost } from './support.js';
import { syntheticPluginCatalog, syntheticPluginManifest } from './synthetic-plugin.js';

const FIXTURE_PLUGIN_ID = '@fixture/run-preparation';
const FIXTURE_CATALOG = syntheticPluginCatalog([
  syntheticPluginManifest({ id: FIXTURE_PLUGIN_ID, key: 'fixture-run-preparation' }),
]);

function submit(overrides: Partial<RunSubmit> = {}): RunSubmit {
  return {
    sessionId: 'prepared',
    budgetLease: Symbol('fixture') as never,
    text: '继续原任务',
    at: Date.now(),
    sandboxMode: 'read-only',
    inputId: 'input-1',
    ...overrides,
  };
}

function contributions(wait: (ask: InputResponder) => Promise<void>) {
  const registry = createPluginContributionRegistry();
  registry.register(
    { id: FIXTURE_PLUGIN_ID, version: '0.0.1', generation: 1 },
    'run',
    'fixture-preparation',
    runContribution({
      materialize: async () => ({}),
      prepare: async ({ input }) => ({ wait: () => wait(input) }),
    }),
  );
  return registry;
}

const request: InputRequest = {
  type: 'input',
  prompt: '请完成插件准备。',
  choices: [{ id: 'ready', label: '继续' }],
  allowCustom: false,
};

describe('通用插件运行准备', () => {
  it('准备完成前释放运行槽，收到答复后把原提交放回队首', async () => {
    const registry = contributions(async (ask) => {
      await ask(request, { signal: new AbortController().signal });
    });
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await host.createSession('prepared', 'w1');
        const requeue = vi.spyOn(host.sessions, 'requeueFront');

        await expect(deferPluginRunPreparation(host, submit())).resolves.toBe(true);
        await expect.poll(() => host.requests.list('prepared').length).toBe(1);
        expect(host.sessions.require('prepared').phase).toBe('needs-input');
        const pending = host.requests.list('prepared')[0]!;
        expect(
          host.answerRequest('prepared', pending.id, { type: 'input', outcome: 'answered' }),
        ).toBe(true);
        await expect.poll(() => requeue.mock.calls.length).toBe(1);
        expect(requeue.mock.calls[0]?.[1]).toMatchObject({
          id: 'input-1',
          text: '继续原任务',
          pluginPreparationComplete: true,
        });
      },
      { pluginContributions: registry, pluginCatalog: FIXTURE_CATALOG },
    );
  });

  it('无准备、已经准备或无人值守提交都不延后', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('prepared', 'w1');
      await expect(
        deferPluginRunPreparation(host, submit({ pluginPreparationComplete: true })),
      ).resolves.toBe(false);
      await expect(
        deferPluginRunPreparation(
          host,
          submit({
            preapproval: parseUnattendedPreapproval({
              approvedMode: 'read-only',
              allowedViolations: [],
            }),
          }),
        ),
      ).resolves.toBe(false);
      await expect(deferPluginRunPreparation(host, submit())).resolves.toBe(false);
    });
  });

  it('宿主关闭会中止尚未答复的准备，不允许迟到答复恢复任务', async () => {
    const waiting = vi.fn();
    const registry = contributions(async (ask) => {
      waiting();
      await ask(request, { signal: new AbortController().signal });
    });
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await host.createSession('prepared', 'w1');
        await deferPluginRunPreparation(host, submit());
        await expect.poll(() => host.requests.list('prepared').length).toBe(1);
        const id = host.requests.list('prepared')[0]!.id;

        stopPluginRunPreparations(host);

        await expect.poll(() => host.requests.list('prepared').length).toBe(0);
        expect(host.answerRequest('prepared', id, { type: 'input', outcome: 'answered' })).toBe(
          false,
        );
        expect(waiting).toHaveBeenCalledOnce();
      },
      { pluginContributions: registry, pluginCatalog: FIXTURE_CATALOG },
    );
  });
});
