/**
 * 沙箱探测（`topos-observability` design D5，`topos-cli` design D2）。
 *
 * **真调一次 `confine`**，拿回后端 id 与执行完整性。不查二进制在不在、不看内核
 * 版本号——那两样都证明不了限制会生效。
 *
 * 本文件用注入的替身，为的是让"拿回 partial"「后端抛错」这些**本机复现不了**的
 * 分支可确定地出现。对着真沙箱的那一档在 `topos-cli` 那边（它断的是跨主机成立的
 * 不变量），两边合起来才完整。
 */
import { SandboxUnavailableError } from '@topos/core';
import type { ConfinedArgv, SandboxPolicy, SandboxSeam } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { probeSandbox } from '@/node/sandbox.js';

interface Recorded {
  readonly argv: readonly string[];
  readonly policy: SandboxPolicy;
}

function seamOf(
  result: Pick<ConfinedArgv, 'backend' | 'enforcement'>,
  into: Recorded[] = [],
): SandboxSeam {
  return {
    confine(argv, policy) {
      into.push({ argv, policy });
      return { ...result, argv, denialSignatures: [], runnerFailureRules: [] };
    },
  };
}

function throwingSeam(error: unknown): SandboxSeam {
  return {
    confine() {
      throw error;
    },
  };
}

describe('拿得回档位时', () => {
  it('后端与完整性都落实，且部署要求原样带出', () => {
    const facts = probeSandbox({
      sandbox: seamOf({ backend: 'seatbelt', enforcement: 'full' }),
      workspaceRoot: '/tmp/ws',
      required: 'partial',
    });

    expect([facts.available, facts.backend, facts.enforcement, facts.required]).toEqual([
      true,
      'seatbelt',
      'full',
      'partial',
    ]);
  });

  /**
   * **用 `read-only` 探，且工作区根必须是传进来的那个。**
   *
   * `read-only` 是最紧的一档，能过它就说明限制真的接上了。工作区根喂错，
   * 探的是另一棵目录树里的沙箱——一份看着正常、内容却答非所问的报告。
   */
  it('探的是最紧的那一档，工作区根用调用方给的', () => {
    const seen: Recorded[] = [];
    probeSandbox({
      sandbox: seamOf({ backend: 'bwrap', enforcement: 'full' }, seen),
      workspaceRoot: '/tmp/somewhere',
      required: 'full',
    });

    expect(seen.map((one) => [one.policy.mode, one.policy.workspaceRoot])).toEqual([
      ['read-only', '/tmp/somewhere'],
    ]);
  });

  it('拿到 partial 与拿到 full 的说明不是同一句', () => {
    const partial = probeSandbox({
      sandbox: seamOf({ backend: 'x', enforcement: 'partial' }),
      workspaceRoot: '/tmp/ws',
      required: 'full',
    });
    const full = probeSandbox({
      sandbox: seamOf({ backend: 'x', enforcement: 'full' }),
      workspaceRoot: '/tmp/ws',
      required: 'full',
    });

    expect(partial.detail).not.toBe(full.detail);
  });

  /** 载荷**从不执行**：`confine` 是纯函数，只把 argv 包装出来。 */
  it('只包一条命令，不起任何进程', () => {
    const seen: Recorded[] = [];
    probeSandbox({
      sandbox: seamOf({ backend: 'x', enforcement: 'full' }, seen),
      workspaceRoot: '/tmp/ws',
      required: 'full',
    });

    expect(seen.length).toBe(1);
  });
});

describe('拿不回来时', () => {
  it('如实报不可用，且不把后端与档位编一个出来', () => {
    const facts = probeSandbox({
      sandbox: throwingSeam(new SandboxUnavailableError(['seatbelt', 'bwrap'])),
      workspaceRoot: '/tmp/ws',
      required: 'full',
    });

    expect([facts.available, facts.backend, facts.enforcement]).toEqual([
      false,
      undefined,
      undefined,
    ]);
  });

  /**
   * `SandboxUnavailableError` 的消息里已经写明了试过哪些后端，**重写一遍只会丢信息**。
   */
  it('原样带出后端自己那句话，不另起措辞', () => {
    const facts = probeSandbox({
      sandbox: throwingSeam(new Error('试过 seatbelt、bwrap，都不成')),
      workspaceRoot: '/tmp/ws',
      required: 'partial',
    });

    expect([facts.detail, facts.required]).toEqual(['试过 seatbelt、bwrap，都不成', 'partial']);
  });

  it('抛出来的不是 Error 也不炸——探测自己崩掉等于把"哪里坏了"换成"整个都坏了"', () => {
    expect(
      probeSandbox({
        sandbox: throwingSeam('一串字符串'),
        workspaceRoot: '/tmp/ws',
        required: 'full',
      }).detail,
    ).toBe('一串字符串');
  });
});
