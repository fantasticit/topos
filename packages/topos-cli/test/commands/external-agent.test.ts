import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import type { PluginCliCommandContext } from '@topos/plugin-node-api';
import { runLegacyCompatibility } from '@/cli.js';

async function externalOwnerRegistry(
  execute: (context: PluginCliCommandContext) => number | Promise<number> = () => 0,
) {
  const registry = createPluginContributionRegistry();
  await activateExternalOwner(registry, '@fixture/external-owner', '--fixture-agent', execute);
  return registry;
}

async function activateExternalOwner(
  registry: ReturnType<typeof createPluginContributionRegistry>,
  id: string,
  triggerOption: string,
  execute: (context: PluginCliCommandContext) => number | Promise<number>,
) {
  const plugin = { id, version: '1.0.0', generation: 1 };
  const manifest = {
    id: plugin.id,
    version: plugin.version,
    protocol: { major: 1, minor: 2 },
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      key: 'fixture-external',
      title: '外部运行夹具',
      description: '验证固定命令通过通用贡献 owner 查询可用性。',
      defaultEnabled: true,
      environmentKey: 'TOPOS_FIXTURE_EXTERNAL',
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
      events: [],
      interceptors: [],
      backgroundServices: [],
      lifecycles: [],
      providedSlots: [],
      consumedSlots: [],
      legacyCliCompatibilities: [
        {
          id: 'external-run-v1',
          version: 1,
          command: 'run',
          triggerOptions: [triggerOption],
          removeIn: '2.0.0',
        },
      ],
    },
  } as never;
  registry.declareManifest(manifest);
  registry.beginActivation(plugin, manifest);
  registry.register(plugin, 'legacy-cli-compatibility', 'external-run-v1', {
    claim: () => true,
    execute,
  });
  await registry.completeActivation(plugin);
  return plugin;
}

it('owner 未激活时显式旧参数不回退主模型', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-disabled-'));
  try {
    const registry = createPluginContributionRegistry();
    const active = await externalOwnerRegistry();
    registry.declareManifest(active.manifests()[0]!);
    await expect(
      runLegacyCompatibility(
        ['run', '--fixture-agent', 'fixture'],
        { out() {}, err() {} },
        { TOPOS_HOME: home },
        home,
        registry,
        { homedir: home },
      ),
    ).resolves.toBe(2);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('CLI 把旧 argv 只交给精确 active owner，并提供通用会话宿主', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-cli-'));
  let sawSessionHost = false;
  try {
    const registry = await externalOwnerRegistry(async (context) => {
      sawSessionHost = context.sessionHost !== undefined;
      const run = await context.processRuns?.open({ runId: 'fixture', workspaceRoot: home });
      expect(run).toBeDefined();
      await expect(
        run!.processes.launch({
          requestId: 'fixture',
          executableId: 'fixture',
          args: [],
          inheritEnvKeys: [],
          cwdKind: 'workspace',
          cwdReference: run!.processes.workspaceCwd,
          network: false,
          gui: false,
          signals: ['terminate'],
          readyDeadlineMs: 1,
          health: 'process',
          restart: { maxAttempts: 0, windowMs: 60_000 },
          stdout() {},
          stderr() {},
        }),
      ).rejects.toThrow(/catalog-identity-mismatch|grant-missing/u);
      run?.close();
      return 7;
    });
    await expect(
      runLegacyCompatibility(
        ['run', '--fixture-agent', 'fixture'],
        { out() {}, err() {} },
        { TOPOS_HOME: home },
        home,
        registry,
        { homedir: home },
      ),
    ).resolves.toBe(7);
    expect(sawSessionHost).toBe(true);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

it('同一顶层命令有多个 owner 时只给显式命中的 exact owner 签发进程附件', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-exact-owner-'));
  try {
    const registry = createPluginContributionRegistry();
    const first = async (context: PluginCliCommandContext) => {
      expect(context.processRuns).toBeDefined();
      return 11;
    };
    const second = async () => 12;
    await activateExternalOwner(registry, '@fixture/first-owner', '--first-agent', first);
    await activateExternalOwner(registry, '@fixture/second-owner', '--second-agent', second);

    await expect(
      runLegacyCompatibility(
        ['run', '--first-agent', 'fixture'],
        { out() {}, err() {} },
        { TOPOS_HOME: home },
        home,
        registry,
        { homedir: home },
      ),
    ).resolves.toBe(11);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
