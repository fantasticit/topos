/**
 * Agent 运行时的就绪自报（`topos-plugin-readiness-status` tasks 2.3）：只读用户级配置里落盘的检查结论，
 * 判据是「每一个已启用的档案，上一次检查都没找到程序」。没检查过的档案算「不知道」，不算缺。
 * 真配置存储，判答复的形状，不判措辞。
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { AgentAvailabilityState } from '@/check.js';
import { updateExternalConfig } from '@/config.js';
import { EXTERNAL_READINESS_METHOD, externalReadinessControl } from '@/readiness.js';

let home: string;
let runtime: ProcessContext;

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), 'topos-external-readiness-'));
  runtime = createProcessContext({ home });
});

afterEach(async () => {
  runtime.dispose();
  await rm(home, { recursive: true, force: true });
});

/** 只留下给定的档案（启停）与它们各自的检查结论；`undefined` 表示从未检查过。 */
async function seed(
  profiles: readonly {
    readonly id: string;
    readonly enabled: boolean;
    readonly state?: AgentAvailabilityState;
  }[],
): Promise<void> {
  await updateExternalConfig(runtime.docs, (config) => ({
    ...config,
    profiles: profiles.map((item) => ({
      id: item.id,
      name: item.id,
      provider: 'codex' as const,
      command: 'codex',
      enabled: item.enabled,
    })),
    checks: profiles.flatMap((item) =>
      item.state === undefined
        ? []
        : [{ profileId: item.id, state: item.state, checkedAt: 1, guideUrl: '' }],
    ),
  }));
}

async function readiness(): Promise<unknown> {
  return externalReadinessControl.handle({ home, runtime }, EXTERNAL_READINESS_METHOD, {});
}

const NOT_READY = { ready: false, needsConfig: expect.any(String) };

describe('Agent 运行时就绪自报', () => {
  it('缺省配置、从未检查（缺省常态）→ 就绪，不提示', async () => {
    expect(await readiness()).toEqual({ ready: true });
  });

  it('每一个已启用的档案都检查过且都没找到程序 → 差一件事', async () => {
    await seed([
      { id: 'a', enabled: true, state: 'not-installed' },
      { id: 'b', enabled: true, state: 'not-installed' },
    ]);

    expect(await readiness()).toEqual(NOT_READY);
  });

  it('停用的档案不参与判断：已启用的都没找到即提示', async () => {
    await seed([
      { id: 'a', enabled: true, state: 'not-installed' },
      { id: 'off', enabled: false, state: 'ready' },
    ]);

    expect(await readiness()).toEqual(NOT_READY);
  });

  it('只要有一个已启用的档案找到了程序 → 就绪（其余没装是用户的选择）', async () => {
    await seed([
      { id: 'a', enabled: true, state: 'not-installed' },
      { id: 'b', enabled: true, state: 'not-authenticated' },
    ]);

    expect(await readiness()).toEqual({ ready: true });
  });

  it('有已启用的档案从未检查过 → 不知道它装没装，按就绪答', async () => {
    await seed([
      { id: 'a', enabled: true, state: 'not-installed' },
      { id: 'unchecked', enabled: true },
    ]);

    expect(await readiness()).toEqual({ ready: true });
  });

  it('一个已启用的档案都没有 → 就绪（不是缺程序，是用户停用了全部）', async () => {
    await seed([{ id: 'off', enabled: false, state: 'not-installed' }]);

    expect(await readiness()).toEqual({ ready: true });
  });

  it('拿不到配置存储 → 抛出（平台按「不知道」处理）', async () => {
    await expect(
      externalReadinessControl.handle({ home }, EXTERNAL_READINESS_METHOD, {}),
    ).rejects.toMatchObject({ code: 'PLUGIN_RUNTIME_UNAVAILABLE' });
  });

  it('清单把这个方法登记为就绪自报，且它在已声明的 control 里', async () => {
    const manifest = JSON.parse(
      await readFile(path.join(process.cwd(), 'package.json'), 'utf8'),
    ) as {
      readonly toposPlugin: {
        readonly declares: {
          readonly controls: readonly string[];
          readonly readiness?: { readonly status: string };
        };
      };
    };

    expect(manifest.toposPlugin.declares.readiness).toEqual({ status: EXTERNAL_READINESS_METHOD });
    expect(manifest.toposPlugin.declares.controls).toContain(EXTERNAL_READINESS_METHOD);
  });
});
