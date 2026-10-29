import { expect, it, vi } from 'vitest';
import plugin from '@/plugin.js';
import { readFileSync } from 'node:fs';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import type {
  PluginRegistrar,
  PluginControlContribution,
  ToolExtensionContribution,
  PluginBackgroundServiceContribution,
} from '@topos/plugin-node-api';

it('统一插件注册面贡献页面、工具和本地日历同步生命周期', async () => {
  const registered = new Map<string, unknown>();
  await plugin.activate({
    register: (kind: string, id: string, contribution: unknown) => {
      registered.set(`${kind}:${id}`, contribution);
    },
  } as unknown as PluginRegistrar);
  const manifest = parseToposPluginManifest(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8'),
  );
  expect(Array.isArray(manifest.declares.internalTerms)).toBe(true);
  for (const tool of manifest.declares.tools) {
    expect(registered.has(`tool:${tool.id}`)).toBe(true);
  }
  for (const surface of manifest.declares.surfaces) {
    expect(registered.has(`surface:${surface.id}`)).toBe(true);
  }
  expect(registered.has('surface:personal-calendar')).toBe(true);
  expect(registered.has('background-service:calendar-sync')).toBe(true);
  const rows = new Map<string, string>();
  const run = vi.fn(async () => ({
    exitCode: 0,
    stdout: JSON.stringify({ account: 'local:calendar', meetings: [] }),
    stderr: '',
    timedOut: false,
    outputTruncated: false,
  }));
  const runtime = {
    runner: { run },
    homedir: '.',
    docs: {
      read: async (key: string) => rows.get(key) ?? null,
      write: async (key: string, value: string) => {
        rows.set(key, value);
      },
    },
  };
  const control = registered.get('control:calendar.save') as PluginControlContribution;
  const context = {
    runtime,
    userId: 'owner',
    home: '',
  } as never;
  await control.handle(context, 'calendar.save', { title: '计划评审', date: '2026-10-15' });
  const contribution = registered.get('tool:calendar_list') as ToolExtensionContribution;
  const tools = await contribution.toolExtension({
    run: { session: { workspace: { process: runtime, userId: 'owner' } } },
  } as never);
  const output = await tools
    .find((tool) => tool.name === 'calendar_list')!
    .execute({}, {} as never);
  expect(JSON.parse(output.output)).toMatchObject({
    items: [expect.objectContaining({ title: '计划评审' })],
  });
  const background = registered.get(
    'background-service:calendar-sync',
  ) as PluginBackgroundServiceContribution;
  const service = await background.start(context);
  const sync = registered.get('control:calendar.sync.status') as PluginControlContribution;
  expect(await sync.handle(context, 'calendar.sync.status', { provider: 'outlook' })).toMatchObject(
    {
      connected: false,
    },
  );
  await expect(sync.handle(context, 'calendar.sync.connect', { provider: 'qq' })).rejects.toThrow();
  if (process.platform === 'win32') {
    expect(
      await sync.handle(context, 'calendar.sync.connect', { provider: 'outlook' }),
    ).toMatchObject({ connected: true });
    expect(run).toHaveBeenCalledTimes(1);
  }
  await service.close();
  await expect(
    sync.handle(context, 'calendar.sync.status', { provider: 'outlook' }),
  ).rejects.toThrow();
  await expect(control.handle({ home: '' }, 'calendar.list', {})).rejects.toThrow();
});
