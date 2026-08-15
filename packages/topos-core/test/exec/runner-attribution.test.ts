import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { classifyExecution, type ClassifierRules } from '@/exec/classify';

/**
 * 用**真实子进程**复现 design D6 记录的那个故障形态，且不依赖任何内核限制机制——
 * 因此它在所有主机上都跑，不会自动跳过。会自动跳过的测试扛不住回归。
 *
 * 形态：某启动器在每次执行前都打印一行良性提示，随后 exec 载荷；载荷是一个
 * 正常执行、以「无匹配」的非零状态结束的搜索命令。
 */
const BENIGN = 'topos-stub-launcher: kernel ABI is older than requested, degrading to partial';

const RULES: ClassifierRules = {
  denialSignatures: ['Permission denied'],
  runnerFailureRules: [
    {
      allowedExitCodes: [125],
      fatalSignatures: ['topos-stub-launcher: '],
      informationalLines: [BENIGN],
    },
  ],
};

let base = '';
let launcher = '';
let broken = '';
let haystack = '';

function writeScript(file: string, body: string): void {
  fs.writeFileSync(file, body, { mode: 0o755 });
}

beforeAll(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'topos-exec-attr-')));
  haystack = path.join(base, 'haystack.txt');
  fs.writeFileSync(haystack, 'alpha\nbeta\n');

  launcher = path.join(base, 'launcher.sh');
  writeScript(launcher, `#!/bin/sh\necho '${BENIGN}' >&2\nexec "$@"\n`);

  broken = path.join(base, 'broken-launcher.sh');
  writeScript(
    broken,
    `#!/bin/sh\necho '${BENIGN}' >&2\n` +
      `echo 'topos-stub-launcher: failed to apply restrictions' >&2\nexit 125\n`,
  );
});

afterAll(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

describe('exec 归因 · 真实子进程', () => {
  it('启动器打印良性提示后，载荷以「无匹配」的退出码 1 结束 → 不是运行器失败', () => {
    const result = spawnSync(launcher, ['/usr/bin/grep', 'zzzz-no-such-token', haystack], {
      encoding: 'utf8',
    });

    // 先钉住替身本身确实复现了那个形态，否则下面的断言可能在测空气。
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(BENIGN);

    const attribution = classifyExecution(
      { exitCode: result.status, stderr: result.stderr },
      RULES,
    );

    expect(attribution.verdict).toBe('ordinary');
    expect(attribution.evidence).toEqual([]);
  });

  it('同一个启动器真的失败时（致命行 + 约定退出码）判为运行器失败', () => {
    const result = spawnSync(broken, ['/usr/bin/grep', 'alpha', haystack], { encoding: 'utf8' });

    expect(result.status).toBe(125);

    const attribution = classifyExecution(
      { exitCode: result.status, stderr: result.stderr },
      RULES,
    );

    expect(attribution.verdict).toBe('runner-failure');
    expect(attribution.evidence).toEqual(['topos-stub-launcher: failed to apply restrictions']);
  });

  it('载荷成功时既不是拒绝也不是运行器失败，良性提示不影响判定', () => {
    const result = spawnSync(launcher, ['/usr/bin/grep', 'alpha', haystack], { encoding: 'utf8' });

    expect(result.status).toBe(0);

    const attribution = classifyExecution(
      { exitCode: result.status, stderr: result.stderr },
      RULES,
    );

    expect(attribution.verdict).toBe('ordinary');
    expect(attribution.stderr).toContain(BENIGN);
  });
});
