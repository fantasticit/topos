import type { PluginLegacyCliCompatibilityContribution } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import {
  assertLegacyCliCompatibilityDeclarations,
  createPluginContributionRegistry,
  dispatchLegacyPluginCliCompatibility,
} from '@/index.js';

const declaration = {
  id: 'legacy-run',
  version: 1 as const,
  command: 'run',
  triggerOptions: ['--fixture-agent'],
  removeIn: '2.0.0',
};

function manifest(
  id = '@fixture/owner',
  compatibility = declaration,
  protocol = { major: 1, minor: 2 },
) {
  return {
    id,
    version: '1.0.0',
    protocol,
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      key: id,
      title: '所有者',
      description: '测试所有者。',
      defaultEnabled: false,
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
      legacyCliCompatibilities: [compatibility],
      events: [],
      interceptors: [],
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    },
  } as const;
}

function context(errors: string[] = []) {
  return {
    io: { out() {}, err: (text: string) => errors.push(text) },
    env: {},
    runtime: {} as never,
    userId: 'local',
    workspaceId: 'default',
    now: () => 1,
    isProcessAlive: () => true,
  };
}

async function activate(
  registry: ReturnType<typeof createPluginContributionRegistry>,
  ownerManifest = manifest(),
  contribution: PluginLegacyCliCompatibilityContribution = {
    claim: () => true,
    execute: () => 0,
  },
) {
  const owner = { id: ownerManifest.id, version: ownerManifest.version, generation: 1 };
  registry.declareManifest(ownerManifest);
  registry.beginActivation(owner, ownerManifest);
  const revoke = registry.register(
    owner,
    'legacy-cli-compatibility',
    ownerManifest.declares.legacyCliCompatibilities[0]!.id,
    contribution,
  );
  await registry.completeActivation(owner);
  return { owner, revoke };
}

describe('旧 CLI 兼容贡献', () => {
  it('停用 owner 的显式 alias 只报告不可用，不调用任何行为', async () => {
    const registry = createPluginContributionRegistry();
    const errors: string[] = [];
    registry.declareManifest(manifest());

    await expect(
      dispatchLegacyPluginCliCompatibility(
        ['run', '--fixture-agent', 'fixture'],
        registry,
        context(errors),
      ),
    ).resolves.toBe(2);
    expect(errors).toHaveLength(1);
    expect(registry.list('legacy-cli-compatibility')).toEqual([]);
  });

  it('停用 owner 不参与动态 claim', async () => {
    const registry = createPluginContributionRegistry();
    registry.declareManifest(manifest());

    await expect(
      dispatchLegacyPluginCliCompatibility(['run', '--session', 'owned'], registry, context()),
    ).resolves.toBeUndefined();
  });

  it('活跃 owner 执行显式 alias 而不调用 claim', async () => {
    const registry = createPluginContributionRegistry();
    const claim = vi.fn(() => false);
    const execute = vi.fn(() => 7);
    await activate(registry, manifest(), { claim, execute });

    await expect(
      dispatchLegacyPluginCliCompatibility(
        ['run', '任务', '--fixture-agent', 'fixture'],
        registry,
        context(),
      ),
    ).resolves.toBe(7);
    expect(claim).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ argv: ['任务', '--fixture-agent', 'fixture'] }),
    );
  });

  it('动态 claim 跨越 generation 排空时拒绝执行', async () => {
    const registry = createPluginContributionRegistry();
    let release!: (claimed: boolean) => void;
    const claim = vi.fn(() => new Promise<boolean>((resolve) => (release = resolve)));
    const execute = vi.fn(() => 0);
    const { owner } = await activate(registry, manifest(), { claim, execute });

    const dispatching = dispatchLegacyPluginCliCompatibility(
      ['run', '--session', 'owned'],
      registry,
      context(),
    );
    await vi.waitFor(() => expect(claim).toHaveBeenCalledOnce());
    const draining = registry.drain(owner);
    release(false);

    await expect(dispatching).rejects.toThrow(/generation|换代|失效/u);
    expect(execute).not.toHaveBeenCalled();
    await draining;
  });

  it('execute 跨越 generation 排空时拒绝返回旧结果', async () => {
    const registry = createPluginContributionRegistry();
    let release!: (exitCode: number) => void;
    const execute = vi.fn(() => new Promise<number>((resolve) => (release = resolve)));
    const { owner } = await activate(registry, manifest(), { claim: () => true, execute });

    const dispatching = dispatchLegacyPluginCliCompatibility(
      ['run', '--fixture-agent', 'fixture'],
      registry,
      context(),
    );
    await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
    const draining = registry.drain(owner);
    release(0);

    await expect(dispatching).rejects.toThrow(/generation|换代|失效/u);
    await draining;
  });

  it('两个活跃 owner 可能动态认领同一命令时零 claim、零 execute', async () => {
    const registry = createPluginContributionRegistry();
    const firstClaim = vi.fn(() => true);
    const firstExecute = vi.fn(() => 0);
    const secondClaim = vi.fn(() => true);
    const secondExecute = vi.fn(() => 0);
    const secondDeclaration = {
      ...declaration,
      id: 'other-run',
      triggerOptions: ['--other-fixture'],
    };
    await activate(registry, manifest('@fixture/first'), {
      claim: firstClaim,
      execute: firstExecute,
    });
    await activate(registry, manifest('@fixture/second', secondDeclaration), {
      claim: secondClaim,
      execute: secondExecute,
    });

    await expect(
      dispatchLegacyPluginCliCompatibility(['run', '--session', 'owned'], registry, context()),
    ).rejects.toThrow(/多个插件/u);
    expect(firstClaim).not.toHaveBeenCalled();
    expect(firstExecute).not.toHaveBeenCalled();
    expect(secondClaim).not.toHaveBeenCalled();
    expect(secondExecute).not.toHaveBeenCalled();
  });

  it('静态 command 与 trigger 重叠时在激活前 fail closed', () => {
    const second = { ...declaration, id: 'other-run', triggerOptions: ['--fixture-agent'] };

    expect(() =>
      assertLegacyCliCompatibilityDeclarations([
        { manifest: manifest('@fixture/first') },
        { manifest: manifest('@fixture/second', second) },
      ]),
    ).toThrow(/冲突/u);
  });

  it('激活失败、协议不兼容与贡献撤销均不调用行为', async () => {
    const registry = createPluginContributionRegistry();
    const claim = vi.fn(() => true);
    const execute = vi.fn(() => 0);
    const failedManifest = manifest('@fixture/failed');
    const failed = { id: failedManifest.id, version: failedManifest.version, generation: 1 };
    registry.declareManifest(failedManifest);
    registry.beginActivation(failed, failedManifest);
    registry.failActivation(failed);
    registry.declareManifest(
      manifest(
        '@fixture/incompatible',
        { ...declaration, id: 'incompatible-run' },
        { major: 2, minor: 0 },
      ),
    );
    const { revoke } = await activate(registry, manifest(), { claim, execute });
    revoke();

    await expect(
      dispatchLegacyPluginCliCompatibility(['run', '--session', 'owned'], registry, context()),
    ).resolves.toBeUndefined();
    expect(claim).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('只把 -- 前的完整 raw token 当显式触发，并在退役版本停止认领', async () => {
    const registry = createPluginContributionRegistry();
    const execute = vi.fn(() => 0);
    const claim = vi.fn(() => false);
    await activate(registry, manifest(), { claim, execute });

    for (const argv of [
      ['run', '--fixture-agent=value'],
      ['run', '--', '--fixture-agent', 'fixture'],
    ]) {
      await expect(
        dispatchLegacyPluginCliCompatibility(argv, registry, context(), '1.9.0'),
      ).resolves.toBeUndefined();
    }
    await expect(
      dispatchLegacyPluginCliCompatibility(
        ['run', '--fixture-agent', 'fixture'],
        registry,
        context(),
        '2.0.0',
      ),
    ).resolves.toBeUndefined();
    expect(execute).not.toHaveBeenCalled();
    expect(claim).toHaveBeenCalledTimes(2);
  });

  it('同 id 但版本不匹配的活跃贡献不能冒充 alias owner', async () => {
    const registry = createPluginContributionRegistry();
    const ownerManifest = manifest();
    const wrongVersion = { id: ownerManifest.id, version: '2.0.0', generation: 1 };
    const execute = vi.fn(() => 0);
    registry.declareManifest(ownerManifest);
    registry.beginActivation(wrongVersion, ownerManifest);
    registry.register(wrongVersion, 'legacy-cli-compatibility', declaration.id, {
      claim: () => true,
      execute,
    });
    await registry.completeActivation(wrongVersion);

    await expect(
      dispatchLegacyPluginCliCompatibility(
        ['run', '--fixture-agent', 'fixture'],
        registry,
        context(),
      ),
    ).resolves.toBe(2);
    expect(execute).not.toHaveBeenCalled();
  });

  it('畸形运行贡献 fail closed', async () => {
    const registry = createPluginContributionRegistry();
    await activate(registry, manifest(), {} as PluginLegacyCliCompatibilityContribution);

    await expect(
      dispatchLegacyPluginCliCompatibility(
        ['run', '--fixture-agent', 'fixture'],
        registry,
        context(),
      ),
    ).rejects.toThrow(/claim.*execute/u);
  });
});
