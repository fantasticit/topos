import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { createSeatbeltBackend } from '@/exec/backends/seatbelt';
import { probeSandboxBackend } from '@/exec/probe';
import type { ConfinedArgv, SandboxBackend, SandboxPolicy } from '@/exec/sandbox';
import { createNodeSandboxHost, createNodeSandboxProbe } from '@/node';

/**
 * 探针的 Node 实现：**真的起一个进程**。
 *
 * 这里的核心用例（「不限制的后端必须探不过」）在任何 POSIX 主机上都确定地跑，
 * 不依赖内核沙箱——它证明的正是 design D8 要的那件事：探针验的是**限制有没有
 * 生效**，而不是二进制在不在、版本号够不够。
 */
const probe = createNodeSandboxProbe();

/** 一个「装得像后端、实际什么都不限制」的后端：只查存在性的探针会放它过去。 */
const passthrough: SandboxBackend = {
  id: 'passthrough',
  supports: () => true,
  confine: (argv: readonly string[]): ConfinedArgv => ({
    backend: 'passthrough',
    argv: [...argv],
    enforcement: 'full',
    denialSignatures: ['Operation not permitted'],
    runnerFailureRules: [],
  }),
};

describe('node/sandbox-probe · 最小写入命令', () => {
  it('探针根是已解析的绝对路径，目标落在根内且事先不存在', () => {
    const spec = probe.spec();

    expect(path.isAbsolute(spec.workspaceRoot)).toBe(true);
    expect(spec.workspaceRoot).toBe(fs.realpathSync.native(spec.workspaceRoot));
    expect(spec.target.startsWith(`${spec.workspaceRoot}${path.sep}`)).toBe(true);
    expect(fs.existsSync(spec.target)).toBe(false);
  });

  it('每次探测用各自的目标——同一进程里探多个后端不许互相踩', () => {
    expect(probe.spec().target).not.toBe(probe.spec().target);
  });

  it('不加限制地跑这条命令时写是成功的，且跑完不留垃圾', () => {
    const spec = probe.spec();

    const observation = probe.run(spec, spec.argv);

    expect(observation.exitCode).toBe(0);
    expect(observation.wrote).toBe(true);
    expect(fs.existsSync(spec.target)).toBe(false);
  });

  it('连进程都起不来时如实报告，而不是把「没写成」当成限制生效', () => {
    const spec = probe.spec();

    const observation = probe.run(spec, [path.join(spec.workspaceRoot, 'no-such-runner'), 'x']);

    expect(observation.spawnError ?? '').not.toBe('');
    expect(observation.wrote).toBe(false);
  });
});

describe('node/sandbox-probe · 探针验的是限制有没有生效', () => {
  it('不做任何限制的后端探不过，归因是「写真的落了盘」', () => {
    const result = probeSandboxBackend(passthrough, probe);

    expect(result.passed).toBe(false);
    expect(result.reason).toBe('not-enforced');
  });

  it('包装出一条起不来的运行器时探不过，归因是「进程没起来」', () => {
    const broken: SandboxBackend = {
      ...passthrough,
      id: 'broken-runner',
      confine: (argv: readonly string[]): ConfinedArgv => ({
        backend: 'broken-runner',
        argv: ['/nonexistent/topos-runner', ...argv],
        enforcement: 'full',
        denialSignatures: [],
        runnerFailureRules: [],
      }),
    };

    expect(probeSandboxBackend(broken, probe).reason).toBe('launch-failed');
  });
});

const seatbelt = createSeatbeltBackend({ host: createNodeSandboxHost() });
const onMac = seatbelt.supports();

describe.skipIf(!onMac)('node/sandbox-probe · 真内核', () => {
  it('Seatbelt 真的挡住探针的写入，探针据此判它可用', () => {
    const result = probeSandboxBackend(seatbelt, probe);

    expect(result).toMatchObject({ backend: 'seatbelt', passed: true, reason: 'enforced' });
    expect(result.denialDialectMatched).toBe(true);
  });

  it('探针用的是只读策略，探完不给主机留下任何文件', () => {
    const spec = probe.spec();
    const policy: SandboxPolicy = { mode: 'read-only', workspaceRoot: spec.workspaceRoot };

    const observation = probe.run(spec, seatbelt.confine(spec.argv, policy).argv);

    expect(observation.wrote).toBe(false);
    expect(observation.exitCode).not.toBe(0);
    expect(fs.existsSync(spec.target)).toBe(false);
  });
});

describe('真内核用例的可用性本身也要被看见', () => {
  it('macOS 上必须真跑探针，不允许悄悄跳过', () => {
    expect(onMac).toBe(process.platform === 'darwin');
  });
});
