import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { createProcessContext } from '@/composition';
import { LANDLOCK_ABI_DEGRADED_LINES, createLandlockBackend } from '@/exec/backends/landlock';
import { classifyExecution } from '@/exec/classify';
import type { ConfinedArgv, SandboxPolicy } from '@/exec/sandbox';

import { dropHome, makeHome } from '../composition/support';
import { stubHost } from './support';

/**
 * **组装路径的集成回归**（tasks 8.1）。
 *
 * 钉住的是一条完整的产品路径：组合根装配接缝 → `confine()` 包装 → 真的起进程 →
 * 产品分类器归因。形态是 design D6 记录的那次真实故障——**启动器每次都打一行良性
 * 提示，载荷以非零状态正常结束**——它当年被误报成「沙箱不可用」。
 *
 * 两条刻意的选择：
 *
 *  1. **不依赖任何具体搜索实现**。当年的现场是 ripgrep 的「无匹配」退出码 1，
 *     但把 `rg` / `grep` 写进用例，等于让这条回归依赖一个与被测行为无关的第三方
 *     二进制是否存在、以及它的退出码约定是否没变。载荷因此是 `sh -c 'exit 1'`：
 *     「正常执行且非零退出」这件事本身就是全部所需。
 *  2. **规则数据取自产品后端自己**（`LANDLOCK_ABI_DEGRADED_LINES`），不在测试里
 *     另抄一份。抄一份就只能证明「测试里的规则自洽」，产品规则改坏了照样绿。
 */
const BENIGN = LANDLOCK_ABI_DEGRADED_LINES[0] ?? '';

let base = '';
let launcher = '';

const homes: string[] = [];

async function home(): Promise<string> {
  const dir = await makeHome('exec-assembly');
  homes.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map(dropHome));
});

beforeAll(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-assembly-')));
  launcher = path.join(base, 'topos-landlock.sh');
  // 较旧 ABI 的启动器：每次执行前打印一行良性提示，随后 exec 载荷。
  fs.writeFileSync(
    launcher,
    `#!/bin/sh\necho '${BENIGN}' >&2\nwhile [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n`,
    { mode: 0o755 },
  );
});

afterAll(() => {
  if (base !== '') {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

function run(confined: ConfinedArgv): { exitCode: number | null; stderr: string } {
  const [command, ...args] = confined.argv;
  const result = spawnSync(command ?? '', args, { encoding: 'utf8' });
  return { exitCode: result.status, stderr: result.stderr };
}

/** 一台「只装了 Landlock 启动器」的 Linux，启动器就是上面那个替身脚本。 */
function host(): ReturnType<typeof stubHost> {
  return stubHost({
    platform: 'linux',
    tempDirs: [],
    isExecutable: (file: string) => file === launcher,
  });
}

const policy: SandboxPolicy = { mode: 'read-only', workspaceRoot: '/ws' };

describe('组装路径 · 良性提示 + 非零退出不被误报为沙箱故障', () => {
  it('组合根 → confine → 起进程 → 归因，全程走产品代码，判定是普通命令结果', async () => {
    const telemetry = vi.fn();
    const ctx = createProcessContext({
      home: await home(),
      sandboxHost: host(),
      sandboxBackends: [createLandlockBackend({ host: host(), execPath: launcher })],
      sandboxTelemetry: telemetry,
    });

    const confined = ctx.sandbox.confine(['/bin/sh', '-c', 'exit 1'], policy);
    const outcome = run(confined);
    const attribution = classifyExecution(outcome, confined);

    // 先钉住替身确实复现了那个形态，否则下面的断言可能在测空气。
    expect(outcome.exitCode).toBe(1);
    expect(outcome.stderr).toContain(BENIGN);
    expect(attribution.verdict).toBe('ordinary');
    expect(attribution.evidence).toEqual([]);
    // 原始 stderr 一字不改：归因是附加信息，不是对输出的重写。
    expect(attribution.stderr).toBe(outcome.stderr);
    expect(telemetry).toHaveBeenCalledWith(
      expect.objectContaining({
        'topos.sandbox.backend': 'landlock',
        'topos.sandbox.enforcement': 'partial',
      }),
    );
    ctx.dispose();
  });

  it('同一条产品路径上，启动器真的失败时照样被认出来——规则不是被整体关掉了', async () => {
    const broken = path.join(base, 'topos-landlock-broken.sh');
    fs.writeFileSync(
      broken,
      `#!/bin/sh\necho '${BENIGN}' >&2\necho 'topos-landlock: failed to apply ruleset' >&2\nexit 125\n`,
      { mode: 0o755 },
    );
    const brokenHost = stubHost({
      platform: 'linux',
      tempDirs: [],
      isExecutable: (file: string) => file === broken,
    });
    const ctx = createProcessContext({
      home: await home(),
      sandboxHost: brokenHost,
      sandboxBackends: [createLandlockBackend({ host: brokenHost, execPath: broken })],
    });

    const confined = ctx.sandbox.confine(['/bin/sh', '-c', 'exit 1'], policy);
    const attribution = classifyExecution(run(confined), confined);

    expect(attribution.verdict).toBe('runner-failure');
    expect(attribution.evidence).toEqual(['topos-landlock: failed to apply ruleset']);
    ctx.dispose();
  });

  it('组装路径不会静默地把原命令行透传出去：包装结果与原 argv 不同', async () => {
    const ctx = createProcessContext({
      home: await home(),
      sandboxHost: host(),
      sandboxBackends: [createLandlockBackend({ host: host(), execPath: launcher })],
    });

    const confined = ctx.sandbox.confine(['/bin/sh', '-c', 'exit 1'], policy);

    expect(confined.argv[0]).toBe(launcher);
    expect(confined.argv).not.toEqual(['/bin/sh', '-c', 'exit 1']);
    ctx.dispose();
  });
});
