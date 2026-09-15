/**
 * **一次运行的收尾事实要落在盘上**（协议次版本 14，`topos-observability` §1）。
 *
 * 落盘接线由 `test/loop/run-settled.test.ts` 钉住（真跑一次运行，看日志里有没有）。
 * 本文件只钉**类型层面**的三条性质，它们是 `design.md` D2 那段论证的前提——
 * 前提垮了，论证就不成立，而那种垮法不会有任何别的用例发现。
 */
import {
  MODEL_VISIBLE_EVENT_TYPES,
  isModelVisible,
  type SessionEvent,
  type ToolResultEvent,
} from '@/session/types.js';
import { emptyUsage } from '@/protocol/events.js';

import { describe, expect, it } from 'vitest';

const settled: SessionEvent = {
  type: 'run.settled',
  runId: 'r-1',
  status: 'ok',
  usage: emptyUsage(),
  steps: 3,
};

describe('run.settled 是记账事件', () => {
  /**
   * **模型永远看不到自己烧了多少 token。**
   *
   * 这不是"没必要给"，是「模型可见即已记录」那条骨架的反面：模型可见事件每新增一种，
   * 就必须在 `derive.ts` 的投影里给出对应规则。记账事件走的是另一条路——它记录在案
   * 但不进请求，日志里有、模型看不到是允许的，反过来不行。
   */
  it('不进模型历史', () => {
    expect(isModelVisible(settled)).toBe(false);
  });

  /**
   * **登记表一行都没改。**
   *
   * `design.md` D2 用来反驳「新增会话事件类型代价太大」那条既有裁决的关键论据，就是
   * 这一条：记账事件由 `MODEL_VISIBLE` 自动排除，投影规则不受影响。
   *
   * 断言的是**整个集合**而不只是"不含 run.settled"：后者在有人往表里多塞一个类型时
   * 照样绿，而多塞一个类型正是这条论证垮掉的方式——那时投影表就必须跟着改，
   * 而 D2 的整段论证要重新做。
   */
  it('模型可见事件的登记表里没有 run.settled，一行都不多不少', () => {
    expect([...MODEL_VISIBLE_EVENT_TYPES].sort()).toEqual(
      [
        'assistant.message',
        /*
         * **`work.injected` / `subagent.report` / `member.wakeup` 与
         * `compaction.summary` 都不在这里，且这不是"少了四行"。**
         *
         * 这份清单取自 `CORE_MODEL_VISIBLE_KEYS`——core 注册完自己那**四条**投影规则
         * 之后的快照。那四个**类型**仍在 `ModelVisibleEvent` 联合里（冻进 v1、写进了
         * 历史会话日志），但投影规则随实现搬去了 `@topos/plugin-work` / `-subagent` /
         * `-team` / `-memory` / `-context`。D2 那段论证不受影响：它反驳的是"新增会话
         * 事件类型代价太大"，而这里少的五条恰恰证明了**加减一种模型可见事件不必再动
         * core 的骨架文件**。「每一支都有人给它注册过投影器」这条跨包不变量由
         * `test/session/model-visible.test.ts` 的静态扫描守着。
         */
        'system.prompt',
        'tool.result',
        'topos.failure.guidance',
        'topos.language.reminder',
        'user.message',
      ].sort(),
    );
  });
});

/**
 * **两个增补字段都必须可缺省。**
 *
 * 老日志里没有它们，而日志是只追加的——读不回来就等于历史整段作废。这两条看着琐碎，
 * 但它们钉的是「次版本兼容」这句话本身：本次增补敢标次版本而不是主版本，依据就是
 * 老端读不到新字段时能退回增补之前的状态。
 */
describe('增补字段缺省时照常工作', () => {
  it('tool.result 没有 code 时仍是一条合法事件', () => {
    const withoutCode: ToolResultEvent = {
      type: 'tool.result',
      callId: 'c-1',
      name: 'Bash',
      output: '退出码 0',
    };

    expect(isModelVisible(withoutCode)).toBe(true);
    expect(withoutCode.code).toBeUndefined();
  });

  /*
   * **「`subagent.report` 没有 expert 时仍是一条合法事件」那一条搬走了。**
   *
   * 它的判据是 `isModelVisible`，而"这条事件模型看不看得见"现在由
   * `@topos/plugin-subagent` 的注册回答（类型仍留在 core，投影规则跟着实现走了）。
   * 留在这里会变成一条**恒假**的用例：core 这个进程里那个键上没有投影器。
   * 判据搬进那个包的 `test/events.test.ts`，一个字没改。
   */
});
