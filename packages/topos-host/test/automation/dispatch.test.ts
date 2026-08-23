/**
 * 交付那一侧：一次到点的触发**真的变成一条会话 + 一次提交**。
 *
 * 用真宿主而不是假件：这一层全部的价值就在"接得上不接得上"，而假件对那件事
 * 一个字都答不出来（`orphanJobsOf` 那种形态正是这么来的——有实现、有用例、零调用者）。
 * run driver 换成一个只记账的假件，因为本文件不判"跑得对不对"，只判"交出去了没有"。
 */
import { describe, expect, it } from 'vitest';

import { automationSessionIdOf, createAutomationDispatch } from '@/automation/dispatch.js';
import type { AutomationTask } from '@/automation/types.js';
import { readSessionSummon } from '@/session-team.js';

import { openWorkspace, provisionModel, withHost } from '../support.js';

const T0 = Date.UTC(2026, 5, 1, 12, 0, 0);

const WINDOW = { startEpochMs: T0, idempotencyKey: `sched.v1:daily:${T0}` };

function taskOf(overrides: Partial<AutomationTask> = {}): AutomationTask {
  return {
    taskId: 'daily',
    name: '每日汇总',
    enabled: true,
    workspaceId: 'w1',
    prompt: '汇总昨天的进展',
    approvedMode: 'read-only',
    timeZone: 'UTC',
    graceSeconds: 300,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger: { kind: 'interval', every: 5, unit: 'minutes', anchorEpochMs: T0 },
    ...overrides,
  };
}

describe('会话标识', () => {
  it('从「任务 + 窗口」推出来，同一个窗口永远是同一条会话', () => {
    expect(automationSessionIdOf('daily', T0)).toBe(automationSessionIdOf('daily', T0));
    expect(automationSessionIdOf('daily', T0)).not.toBe(automationSessionIdOf('daily', T0 + 1));
    expect(automationSessionIdOf('daily', T0)).not.toBe(automationSessionIdOf('weekly', T0));
  });
});

describe('交付', () => {
  it('开出一条会话，并把任务的提示词提交进去', async () => {
    const submitted: Array<{ sessionId: string; text: string; sandboxMode: string }> = [];
    await withHost(
      async (host) => {
        await openWorkspace(host, 'w1');
        await provisionModel(host);

        await createAutomationDispatch(host)(taskOf(), WINDOW);

        expect(submitted).toHaveLength(1);
        expect(submitted[0]?.sessionId).toBe(automationSessionIdOf('daily', T0));
        expect(submitted[0]?.text).toBe('汇总昨天的进展');
      },
      {
        driver: async (_host, submit) => {
          submitted.push({
            sessionId: submit.sessionId,
            text: submit.text,
            sandboxMode: submit.sandboxMode,
          });
        },
      },
    );
  });

  it('`approvedMode` 原样就是这次运行的沙箱档位，中间没有转换', async () => {
    const modes: string[] = [];
    await withHost(
      async (host) => {
        await openWorkspace(host, 'w1');
        await provisionModel(host);

        await createAutomationDispatch(host)(taskOf({ approvedMode: 'workspace-write' }), WINDOW);

        expect(modes).toEqual(['workspace-write']);
      },
      {
        driver: async (_host, submit) => {
          modes.push(submit.sandboxMode);
        },
      },
    );
  });

  /**
   * 界面上那个「专家」选择器**今天刚被修好**（此前它塌成一条细线根本选不中，
   * 所以没人发现选了也没用）。选得中之后，配了专家的任务若仍以默认 agent 跑，
   * 就是本仓被点名过的那个形状：**界面上配了，运行时静默不理**。
   *
   * 判据落在**会话文档真的带上了那个人**上，而不是"调用过某个函数"——装配那一侧
   * （`run-wiring.ts`）读的正是这份文档，读不到就等于没召唤。
   */
  it('任务配了专家时，这次运行的会话真的带着那位专家', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host, 'w1');
        await provisionModel(host);

        await createAutomationDispatch(host)(
          taskOf({ summon: { kind: 'expert', id: 'ui-designer' } }),
          WINDOW,
        );

        const workspace = await host.workspaceOf('w1');
        expect(
          await readSessionSummon(workspace, automationSessionIdOf('daily', T0), host.env),
        ).toEqual({ kind: 'expert', id: 'ui-designer' });
      },
      { driver: async () => undefined },
    );
  });

  it('任务没配专家时不带任何人——缺省是"不召唤"，不是随便挑一个', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host, 'w1');
        await provisionModel(host);

        await createAutomationDispatch(host)(taskOf(), WINDOW);

        const workspace = await host.workspaceOf('w1');
        expect(
          await readSessionSummon(workspace, automationSessionIdOf('daily', T0), host.env),
        ).toBeUndefined();
      },
      { driver: async () => undefined },
    );
  });

  /**
   * **静默忽略是这里唯一不许有的结局。**
   *
   * 一个名字对不上的专家（用户改过包、或包被卸掉）若被悄悄跳过，任务会以宿主的
   * 默认人格跑完，而运行记录上写着"已提交"——用户没有任何办法发现自己配的那位
   * 根本没上场。
   */
  it('配的专家名字对不上时**当场失败**，一次都不提交', async () => {
    let started = 0;
    await withHost(
      async (host) => {
        await openWorkspace(host, 'w1');
        await provisionModel(host);

        await expect(
          createAutomationDispatch(host)(
            taskOf({ summon: { kind: 'expert', id: '查无此人' } }),
            WINDOW,
          ),
        ).rejects.toThrow(/查无此人/);

        expect(started).toBe(0);
      },
      {
        driver: async () => {
          started += 1;
        },
      },
    );
  });

  /**
   * 提交本身没成时，**别留一个永远等不到的盯梢**。
   *
   * 结局回写是靠内存里那张表认信封的；提交失败之后那条会话再也不会跑起来，
   * 表里那一项就永远清不掉——一次一条，进程活多久漏多久。
   */
  it('提交失败时把盯梢撤掉，并把错原样抛出去', async () => {
    const forgotten: string[] = [];
    const expected: string[] = [];
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      // **刻意不配模型档案**：`host.submit` 第一件事就是解析它，解析不到当场抛。
      const dispatch = createAutomationDispatch(host, {
        expect: (sessionId) => expected.push(sessionId),
        forget: (sessionId) => forgotten.push(sessionId),
      });

      await expect(dispatch(taskOf(), WINDOW)).rejects.toThrow();

      expect(expected).toEqual([automationSessionIdOf('daily', T0)]);
      expect(forgotten).toEqual([automationSessionIdOf('daily', T0)]);
    });
  });

  it('**没绑工作区就当场拒绝**，不去猜一个——猜错就是在用户没预期的目录里改文件', async () => {
    let started = 0;
    await withHost(
      async (host) => {
        await openWorkspace(host, 'w1');
        await provisionModel(host);

        await expect(
          createAutomationDispatch(host)(taskOf({ workspaceId: undefined }), WINDOW),
        ).rejects.toThrow(/未指定工作区/);
        // 一次都不许提交出去。
        expect(started).toBe(0);
      },
      {
        driver: async () => {
          started += 1;
        },
      },
    );
  });
});
