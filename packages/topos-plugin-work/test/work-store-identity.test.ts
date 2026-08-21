/**
 * **递给贡献的工作项存储必须是同一个实例。**
 *
 * 这两条此前住在 core 的 `test/composition/tool-extensions.test.ts`——那时存储由 core
 * 在 `createToolSuite` 内部造出来、顺着 `ToolExtensionContext.workStore` 递给贡献方。
 * 工作项外置之后 core 不再持有它（也不再认识 `WorkStore` 这个类型），同一性改由本包的
 * `workStoreFor(run, config)` 按运行记忆一份来兑现——**要求一字未变，换的只是谁回答它**。
 *
 * 判据也一字未变：落在**事件出口**与**同一性**上，而不是"有没有多几个工具"——
 * 后者换成裸存储照样绿，那正是这条要求被绕过的形态。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createToolSuite } from '@core/composition/index';
import type { AgentEvent } from '@core/protocol/events';

import { WORK_CONFIG_KEY, workStoreFor } from '@/index';
import type { WorkStore } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const BASE = {
  modelName: 'm',
  deploymentMode: 'workspace-write',
  requiredEnforcement: 'full',
} as const;

describe('递给贡献的工作项存储', () => {
  /**
   * **这一条是整个口子存在的理由。**
   *
   * 递裸存储（`createWorkStoreFor(run)`）时，下面这次 `apply`
   * 一帧都不会发——`publishingWorkStore` 的基线只活在它自己那一层，绕过去写的东西
   * 它根本看不见。现象不是报错，是界面上的任务列表少更新一次，要等下一个 `work_*`
   * 调用才追上。判据因此落在**事件出口**上：那是界面唯一的来源。
   */
  it('递的是包过发布层的那一份——贡献写工作项，界面看得见', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const frames: AgentEvent[] = [];
    let handed: WorkStore | undefined;

    createToolSuite(fixture.run, {
      ...BASE,
      extensions: { [WORK_CONFIG_KEY]: {} },
      events: (event: AgentEvent) => frames.push(event),
      toolExtensions: [
        (context) => {
          handed = workStoreFor(context.run, context.config);
          return [];
        },
      ],
    });

    const applied = await handed?.apply([
      {
        kind: 'create',
        item: {
          id: 'w1',
          title: '扩展落下来的一项',
          status: 'pending',
          scope: 'session',
          assignee: { kind: 'self' },
          origin: { kind: 'model' },
        },
      },
    ]);

    expect(applied?.ok).toBe(true);
    /*
     * 判据是**这次写入真的发了一帧、而且帧里有这一项**。
     *
     * 不钉死是 `work.snapshot` 还是 `work.delta`：发布层的第一帧发基线、其后发增量，
     * 而"这是本次装配的第几次写入"不是本用例要守的东西。递裸存储时这里是**零帧**，
     * 两种写法都杀得死；钉死帧型只会让将来动一次基线策略就误红。
     */
    const workFrames = frames.filter((frame) => frame.type.startsWith('work.'));
    expect(workFrames).toHaveLength(1);
    expect(JSON.stringify(workFrames[0])).toContain('扩展落下来的一项');
  });

  /**
   * 与工作项工具**必须是同一个实例**。
   *
   * 各持一份的话，两份 `previous` 基线互不知情：一方写完，另一方下次 diff 会把早就
   * 存在的项报成一次刚发生的 `added`。这与子代理面复用同一份存储是同一条理由
   * （`workStoreFor` 的注释写了长的）。
   */
  it('与工具面用的是同一个实例', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    let handed: WorkStore | undefined;

    createToolSuite(fixture.run, {
      ...BASE,
      extensions: { [WORK_CONFIG_KEY]: {} },
      /*
       * **`events` 不能省。** 不给它，发布层根本不包，于是"包过的"与"裸的"是同一个
       * 对象——这条断言就退化成恒真，把裸存储递进去也照样绿。实测过：省掉它之后，
       * 「递裸存储」这个变异体只被上面那条杀死，本条一声不吭。
       */
      events: () => undefined,
      toolExtensions: [
        (context) => {
          handed = workStoreFor(context.run, context.config);
          return [];
        },
      ],
    });

    /*
     * **判据是"再问一次拿到的还是它"**：`workStoreFor` 按运行记忆一份，因此工具面、
     * 每步注入、子代理账本、流程实例化问到的必然是同一个对象。它此前断的是
     * `suite.workStore`——那个字段随工作项外置一起没了，而它守的东西没变。
     */
    expect(workStoreFor(fixture.run, { extensions: { [WORK_CONFIG_KEY]: {} } })).toBe(handed);
  });
});
