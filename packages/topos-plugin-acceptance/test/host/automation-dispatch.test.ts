/**
 * 交付那一侧：一次到点的触发**真的变成一条会话 + 一次提交**。
 *
 * 用真宿主而不是假件：这一层全部的价值就在"接得上不接得上"，而假件对那件事
 * 一个字都答不出来（`orphanJobsOf` 那种形态正是这么来的——有实现、有用例、零调用者）。
 * run driver 换成一个只记账的假件，因为本文件不判"跑得对不对"，只判"交出去了没有"。
 */
import { parseUnattendedPreapproval } from '@topos/core';
import { deliveryControl, pendingDeliveryPrefix } from '@topos/plugin-assistant-channels';
import type { PluginPeerAccess } from '@topos/plugin-node-api';
import { describe, expect, it } from 'vitest';

import {
  PREAPPROVAL_REMEDY,
  automationRefOfSessionId,
  automationSessionIdOfRun,
  automationSessionIdOf,
  createAutomationDispatch,
} from '@topos/plugin-automation/node/dispatch';
import type { AutomationTask } from '@topos/plugin-automation';
import { isHostError } from '@/errors.js';
import { createPluginPlatformContext } from '@/plugin-platform-context.js';
import { readSessionSummon } from '@/session-summon.js';

import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

const T0 = Date.UTC(2026, 5, 1, 12, 0, 0);

/** 把插件间调用接到消息通道插件真实的 control 执行体上，落的是宿主真实的文档存储。 */
function channelPeers(host: Parameters<typeof createPluginPlatformContext>[0]): PluginPeerAccess {
  return {
    call: async (target, method, params) => {
      expect(target).toBe('@topos/plugin-assistant-channels');
      return deliveryControl.handle(
        { ...createPluginPlatformContext(host), home: host.process.home },
        method,
        { ...params },
      ) as never;
    },
  };
}

const WINDOW = { startEpochMs: T0, idempotencyKey: `sched.v1:daily:${T0}` };

function taskOf(overrides: Partial<AutomationTask> = {}): AutomationTask {
  return {
    taskId: 'daily',
    name: '每日汇总',
    enabled: true,
    workspaceId: 'w1',
    prompt: '汇总昨天的进展',
    approvedMode: 'read-only',
    networkRead: false,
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

  it('手动运行与同一时刻的计划运行不会共用会话', async () => {
    const window = {
      startEpochMs: T0,
      idempotencyKey: `manual:daily:${T0}:123e4567-e89b-42d3-a456-426614174000`,
    };
    const manualId = automationSessionIdOfRun('daily', window.idempotencyKey);
    expect(manualId).not.toBe(automationSessionIdOf('daily', T0));
    expect(automationRefOfSessionId(manualId!)).toMatchObject({ taskId: 'daily' });
    expect(automationRefOfSessionId(automationSessionIdOf('manual-daily', T0))).toMatchObject({
      taskId: 'manual-daily',
    });
  });
});

describe('交付', () => {
  it('开出一条会话，并把任务的提示词提交进去', async () => {
    const submitted: Array<{ sessionId: string; text: string; sandboxMode: string }> = [];
    await withHost(
      async (host) => {
        await openWorkspace(host, 'w1');
        await provisionModel(host);

        await createAutomationDispatch(createPluginPlatformContext(host))(taskOf(), WINDOW);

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

        await createAutomationDispatch(createPluginPlatformContext(host))(
          taskOf({ approvedMode: 'workspace-write' }),
          WINDOW,
        );

        expect(modes).toEqual(['workspace-write']);
      },
      {
        driver: async (_host, submit) => {
          modes.push(submit.sandboxMode);
        },
      },
    );
  });

  it('通知目标失效时仍执行任务，并持久保留待处理通知', async () => {
    let started = 0;
    await withHost(
      async (host) => {
        await openWorkspace(host, 'w1');
        await provisionModel(host);
        await createAutomationDispatch({
          ...createPluginPlatformContext(host),
          peers: channelPeers(host),
        })(taskOf({ deliveryTarget: 'missing-binding' }), WINDOW);
        expect(started).toBe(1);
        expect(await host.process.docs.list(pendingDeliveryPrefix(host.userId))).toHaveLength(1);
      },
      {
        driver: async () => {
          started += 1;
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

        await createAutomationDispatch(createPluginPlatformContext(host))(
          taskOf({ summon: { provider: 'expert-package', id: 'ui-designer' } }),
          WINDOW,
        );

        const workspace = await host.workspaceOf('w1');
        expect(await readSessionSummon(workspace, automationSessionIdOf('daily', T0))).toEqual({
          provider: 'expert-package',
          id: 'ui-designer',
        });
      },
      { driver: async () => undefined },
    );
  });

  it('任务没配专家时不带任何人——缺省是"不召唤"，不是随便挑一个', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host, 'w1');
        await provisionModel(host);

        await createAutomationDispatch(createPluginPlatformContext(host))(taskOf(), WINDOW);

        const workspace = await host.workspaceOf('w1');
        expect(
          await readSessionSummon(workspace, automationSessionIdOf('daily', T0)),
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
          createAutomationDispatch(createPluginPlatformContext(host))(
            taskOf({ summon: { provider: 'expert-package', id: '查无此人' } }),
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
      const dispatch = createAutomationDispatch(createPluginPlatformContext(host), {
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
          createAutomationDispatch(createPluginPlatformContext(host))(
            taskOf({ workspaceId: undefined }),
            WINDOW,
          ),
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

  /**
   * **预先批准配置有误时，那句话的三段是两个包各出一半拼起来的。**
   *
   * core 只说「发生了什么 / 为什么」——它是领域无关的地基，`@topos/cli` 与桌面宿主
   * 的界面根本不是同一个，写死「请在「定时任务」中……」对其中一个必然是假话
   * （理由写在 `@topos/core` 的 `PreapprovalError` 上）。第三段归这一层。
   *
   * 判据落在**两处的拼接关系**上，不落在文案上：core 那句一个字都不许丢（用例不抄
   * 一份副本，而是当场向 core 要），宿主那份下一步读的是同一个常量。措辞怎么改，
   * 这条结构都该照旧成立。
   */
  it('预先批准配置有误：core 那句原样带上，宿主再补上界面上做得到的下一步', async () => {
    // core 的原话当场问它要，**不在用例里抄一份**——抄一份的那天它改了，这里不会红。
    let coreSaid = '';
    try {
      // 插件给这一格起的名字（`label`）由 core 原样带进它的话里。
      parseUnattendedPreapproval({
        approvedMode: 'danger-full-access',
        allowedViolations: [],
        label: '执行权限',
      });
    } catch (error: unknown) {
      coreSaid = (error as Error).message;
    }
    expect(coreSaid.length).toBeGreaterThan(0);

    let started = 0;
    await withHost(
      async (host) => {
        await openWorkspace(host, 'w1');
        await provisionModel(host);

        // 绕开任务文档解析层直接造一个坏值：那正是这一层存在的理由（第二道闸）。
        const forged = taskOf({
          approvedMode: 'danger-full-access' as AutomationTask['approvedMode'],
        });
        const thrown: unknown = await createAutomationDispatch(createPluginPlatformContext(host))(
          forged,
          WINDOW,
        ).catch((error: unknown) => error);

        expect(isHostError(thrown)).toBe(true);
        const said = (thrown as Error).message;
        expect(said).toContain(coreSaid);
        expect(said.endsWith(PREAPPROVAL_REMEDY)).toBe(true);
        /*
         * **拼出来的这一句里，那一格只许有一个名字。** 用户读到的是三段拼起来的
         * 一整句，其中一段来自 core：宿主这边改成界面上的「执行权限」而 core 那边
         * 仍说「预先批准」的话，同一句话里就有两个名字，而其中一个在表单上找不到。
         * 判据落在"不出现那个内部说法"上，不落在措辞上。
         */
        expect(said).not.toContain('预先批准');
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

/**
 * **会话标识的反解**：从 `auto-<taskId>-<窗口起点>` 认出它是哪条任务的哪一次。
 *
 * 导出诊断信息那条路要拿它做两件事：把清单里的一条会话标上"由哪条定时任务触发"，
 * 以及在用户勾中一条定时任务时，把它每一次运行的会话一并带走。
 *
 * **判据是与正向那一个的往返**，不是它认不认得几个手写的样例：两个函数摆在同一个
 * 文件里，格式一旦改动必须同时断在两侧，而只钉死几个字面量的用例在那时照样绿。
 */
describe('会话标识的反解', () => {
  it('与正向那一个往返得回来——任务标识里带减号也不例外', () => {
    for (const taskId of ['daily', 'daily-report', 'a-1', 'x.y_z-2', '9']) {
      const start = T0 + taskId.length;
      expect(automationRefOfSessionId(automationSessionIdOf(taskId, start))).toEqual({
        taskId,
        windowStartEpochMs: start,
      });
    }
  });

  it('手工开的会话认不出来，返回 undefined 而不是编一条任务出来', () => {
    for (const notAuto of [
      '9f1c2d3e',
      'auto',
      'auto-daily',
      // 尾巴不是数字：这条会话恰好叫这个名字，不是一次触发。
      'auto-daily-abc',
      // 前缀只是碰巧以 auto 开头的一个词。
      'automatic-daily-1',
    ]) {
      expect(automationRefOfSessionId(notAuto)).toBeUndefined();
    }
  });
});
