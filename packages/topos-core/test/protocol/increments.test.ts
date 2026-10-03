/**
 * 三条由第一个真实消费者（命令行 TUI）暴露出来的协议增补（design §6 末尾）。
 *
 * 三条的共性是**都属次版本**：新增事件类型与新增字段，旧端经 `$unknown` 逃生舱
 * 或"忽略未知字段"安全降级。因此本文件除了钉住新形状，更要钉住那个降级方向：
 *
 *  1. 增补**不得给解码器加任何新的必填校验**——加了，老发送端的帧就会当场被拒，
 *     "次版本不同则接受"这条随之作废；
 *  2. 新事件对旧端只是未知类型，逃生舱包住之后**转发回去必须逐字节一致**；
 *  3. 进度事件在结构上就没有表达成败的位置——它想参与结局判定也无从下手。
 */
import { describe, expect, it } from 'vitest';

import { decodeServerFrame, encodeFrame } from '@/protocol/codec';
import { isAgentEventType, isSuccessfulRun, unknownAgentEvent } from '@/protocol/events';
import type { MessageEndEvent, RunStatus, ToolProgressEvent } from '@/protocol/events';
import type { EventFrame } from '@/protocol/frames';
import { PROTOCOL_MAJOR_VERSION, PROTOCOL_MINOR_VERSION } from '@/protocol/version';

const head = { v: PROTOCOL_MAJOR_VERSION, runId: 'run-1', seq: 1, ts: 1 } as const;

const line = (raw: Record<string, unknown>): string => JSON.stringify(raw);

/** 解出一个事件帧的事件；解码失败或不是事件帧时直接让用例红。 */
function eventOf(wire: string): unknown {
  const decoded = decodeServerFrame(wire);
  if (!decoded.ok) {
    throw new Error(`解码失败：${decoded.error.code}`);
  }
  if (decoded.frame.kind !== 'event') {
    throw new Error(`不是事件帧：${decoded.frame.kind}`);
  }
  return decoded.frame.event;
}

describe('增补一 · 可冻结的呈现边界', () => {
  it('文本段有显式的结束事件，且它是协议已定义的类型而非逃生舱', () => {
    const event = eventOf(
      line({
        ...head,
        kind: 'event',
        event: { type: 'message.end', channel: 'answer', messageId: 'm-1' },
      }),
    );

    expect(event).toEqual({ type: 'message.end', channel: 'answer', messageId: 'm-1' });
    expect(isAgentEventType('message.end')).toBe(true);
  });

  it('未携带消息标识的文本段同样有结束信号：通道就是定位依据', () => {
    // 缺省 messageId 是协议一直允许的形状（`MessageDeltaEvent.messageId` 可选），
    // 结束信号必须覆盖它——否则匿名段永远冻不了，这条纪律就只覆盖一半。
    const wire = line({
      ...head,
      kind: 'event',
      event: { type: 'message.end', channel: 'reasoning' },
    });

    const event = eventOf(wire);

    expect(event).toEqual({ type: 'message.end', channel: 'reasoning' });
    // 结束事件不带 messageId 时照样原样往返，通道信息不被磨掉。
    expect(encodeFrame({ ...head, kind: 'event', event: event as MessageEndEvent })).toBe(wire);
  });
});

describe('增补二 · 工具执行进度', () => {
  it('进度事件带调用标识与自由文本增量，界面据标识归位', () => {
    const event = eventOf(
      line({
        ...head,
        kind: 'event',
        event: { type: 'tool.progress', callId: 'c-1', text: '› 12 passed\n' },
      }),
    );

    expect(event).toEqual({ type: 'tool.progress', callId: 'c-1', text: '› 12 passed\n' });
  });

  it('进度在结构上就无从参与成败判定——它没有任何表达结局的字段', () => {
    const event: ToolProgressEvent = { type: 'tool.progress', callId: 'c-1', text: '编译中…' };

    expect(Object.keys(event).sort()).toEqual(['callId', 'text', 'type']);
  });
});

describe('增补三 · 运行开始事件携带运行标识', () => {
  it('运行标识从事件本身读到，消费者不必跨层去取帧头', () => {
    const event = eventOf(
      line({
        ...head,
        runId: 'run-42',
        kind: 'event',
        event: { type: 'run.started', runId: 'run-42', sessionId: 's-1' },
      }),
    );

    // 断言只读事件，一次都不碰 decoded.frame.runId——那正是要消灭的跨层取值。
    expect(event).toEqual({ type: 'run.started', runId: 'run-42', sessionId: 's-1' });
  });
});

describe('增补七 · 上下文临近上限', () => {
  it('提醒事件同时给出估算值、上限与触发的阈值——只说"快满了"宿主没法做决定', () => {
    const event = eventOf(
      line({
        ...head,
        kind: 'event',
        event: {
          type: 'context.pressure',
          estimatedTokens: 168_000,
          limitTokens: 200_000,
          thresholdRatio: 0.8,
          thresholdTokens: 160_000,
        },
      }),
    );

    // 三者缺一不可：缺估算值只能显示一句废话；缺上限就无从算余量；
    // 缺阈值则宿主分不清这是"刚过第一档"还是"已经踩到最后一档"。
    expect(event).toEqual({
      type: 'context.pressure',
      estimatedTokens: 168_000,
      limitTokens: 200_000,
      thresholdRatio: 0.8,
      thresholdTokens: 160_000,
    });
    expect(isAgentEventType('context.pressure')).toBe(true);
  });

  it('旧端把它当未知事件接住并原样转发，不是报错丢帧', () => {
    const payload = {
      type: 'context.pressure',
      estimatedTokens: 168_000,
      limitTokens: 200_000,
      thresholdRatio: 0.8,
      thresholdTokens: 160_000,
    };
    const wire = line({ ...head, kind: 'event', event: payload });
    const asOldEnd: EventFrame = {
      ...head,
      kind: 'event',
      event: unknownAgentEvent('context.pressure', payload),
    };

    // 这才是"新增事件只算次版本"的全部依据：旧端不认识它，但既不拒帧也不磨掉载荷，
    // 降级方向是"少显示一条提醒"，而不是"整条连接死掉"。
    expect(encodeFrame(asOldEnd)).toBe(wire);
    expect(decodeServerFrame(wire).ok).toBe(true);
  });
});

describe('增补的降级方向 · 次版本与旧端', () => {
  it('增补都记在次版本号上，且它只增不减', () => {
    // 写死具体数字是有意的：将来再增补一次而忘了抬次版本号，这里立刻红，
    // 而次版本号正是"我可能多发些你不认识的东西"这句话的唯一载体。
    //
    // 它是**累加计数**而非"本文件三条的编号"：本文件的三条落在 3，其后
    // 「工具结束事件自带工具名」（test/protocol/tool-name.test.ts）把它推到 4，
    // 「运行终态增加 unknown_stop」（test/protocol/events.test.ts）再推到 5，
    // 「交付面的两个事件」（test/protocol/artifact-events.test.ts）推到 6，
    // 本文件末尾的「上下文临近上限提醒」（`context.pressure`）再推到 7，
    // 「工作项的增量同步帧与焦点帧」（test/protocol/work-events.test.ts）推到 8，
    // 「子代理的开始 / 状态变更 / 报告三类事件」（test/protocol/subagent-events.test.ts）推到 9，
    // 「工作项视图带上豁免标记」（test/protocol/work-waiver.test.ts）推到 10，
    // 「模型正在生成工具入参」（`tool.pending`，test/model/tool-input-silence.test.ts）推到 11，
    // 「团队成员的开始 / 状态变更 / 报告三类事件」（test/protocol/member-events.test.ts）推到 12，
    // 「一次中止是谁掐的」（`run.finished.interruptedBy`，test/loop/interrupt-reason.test.ts）推到 13。
    // 「让已经发生过的事实留在盘上」——新会话事件 `run.settled` 加上
    // `subagent.report.expert` 与 `tool.result.code` 两个可选字段，推到 14
    // （类型层面的性质在 test/session/run-settled.test.ts，真跑一次运行看它有没有
    // 落盘在 test/loop/run-settled.test.ts；`topos-observability`）。
    // 「团队成员落终态之后把团长叫醒」——新会话事件 `member.wakeup`，推到 15
    // （类型与投影的性质在 test/session/log.test.ts 与 test/observability/replay.test.ts，
    // 真跑一次运行看它有没有落盘、且正文与进模型的那段逐字相同在
    // test/composition/member-lifecycle.test.ts；`topos-team-lifecycle`）。
    // 「能力块自带事件的信封」——新会话事件 `extension`，推到 16
    // （类型、投影与降级的性质在 test/session/model-visible.test.ts 与
    // test/session/extension-escape-hatch.test.ts，线上那一侧在
    // test/protocol/extension-events.test.ts；`topos-pluggable-core`）。
    // **这是最后一次为"新增一种会话事件"抬次版本**：此后能力块的事件全走这个信封。
    // 「工作项视图带上依赖声明」——`WorkItemView.dependsOn`，推到 17
    // （test/protocol/work-depends.test.ts；`topos-team-activity` 一期）。它是**加字段**
    // 而不是加事件类型，因此上面那条"最后一次"没有被推翻。
    // 「MCP elicitation」——输入请求增加 URL、多选与自由输入提示，推到 18。
    // 「可替换的模型上下文快照」——投影新增命名 `slot` 形态，推到 19；记忆事件继续
    // 走既有 `extension` 信封，旧端的降级仍是忽略不认识的扩展事件。
    // 「MCP 工作区持续授权」——边界增加脱敏地址、审批回复增加授权范围，推到 20；
    // 两者都是可选字段，旧端忽略后仍安全降级为单次授权。
    // 「工作项视图带上执行者的实例身份」——`WorkItemView.assigneeRef`，推到 23
    // （test/protocol/work-events.test.ts 的字段覆盖面自检；`topos-team-orchestration` D2）。
    // 它同样是**加字段**：上线的是"派给哪一位"这个身份，"用什么参数干"照旧不上线。
    //
    // 「历史卡片上说得出派的是谁」——`SubagentReportEvent.expert`（**线上那个**），推到 24
    // （形状在 test/protocol/subagent-events.test.ts，投影与"老日志缺它就不补"在
    // test/session/replay.test.ts；它推翻的是 `topos-subagent-dispatch-review` D7 的后半）。
    // 同样是**加可选字段**而不是加事件类型，16 那条"最后一次为新增会话事件抬次版本"
    // 没有被推翻。
    //
    // **这两条本来都写作 23**：它们在两条分支上并行开发、各自抬号，合并时撞在一起。
    // 先落地的 `assigneeRef` 保留 23，`expert` 顺延到 24——版本号是单调计数器。
    // 全包只此一处写死这个数字——两处写死就会有人只改一处，然后把另一处调松。
    // 「外部输入持久回执」——`UserMessageEvent.inputId`，推到 25。
    // 「成员进度」——`member.progress`，推到 31。
    // 「按工具授权」——`ApprovalMatcher` 的 `tool`，推到 32。
    // 「单次请求有多大」——`run.settled.peakInputTokens`，推到 33；
    // 「新会话时间事实」——会话事件 `durationMs` 与组合根落盘时刻，推到 34。
    expect(PROTOCOL_MINOR_VERSION).toBe(35);
    // v1.35：输入请求配置入口改为插件 surface，不再由 core 声明外部服务领域结构。
    // 主版本一个字不许动：加字段、加事件类型都属"多了些什么"，动主版本等于让所有老端当场被拒。
    expect(PROTOCOL_MAJOR_VERSION).toBe(1);
  });

  it('新终态对旧端只是一个未知的状态值，而"判成功"的依据保证它安全降级', () => {
    // 这才是"枚举增补只算次版本"成立的**全部**理由：旧端判成功的依据是等于 `ok`。
    // 它同时钉住反向——若哪天有人把判据改成"不等于 error"，未知状态就会被当成成功，
    // 那时这次增补就得是一次主版本变更。
    const unknownToOldEnds = 'unknown_stop' as RunStatus;

    expect(isSuccessfulRun(unknownToOldEnds)).toBe(false);
    // 增补也没给解码器加任何新校验：带新状态的终态帧照收。
    expect(
      decodeServerFrame(
        line({
          ...head,
          kind: 'event',
          event: {
            type: 'run.finished',
            status: 'unknown_stop',
            usage: {
              inputTokens: 1,
              outputTokens: 1,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              turns: 1,
              wallMs: 1,
            },
          },
        }),
      ).ok,
    ).toBe(true);
  });

  it('增补没有给解码器加新的必填校验：1.2 及更早的发送端发出的帧照常收下', () => {
    const olds = [
      // 老端的 run.started 没有 runId——新端不得因此判错。
      line({ ...head, kind: 'event', event: { type: 'run.started' } }),
      line({ ...head, kind: 'event', event: { type: 'run.started', sessionId: 's-1' } }),
      line({
        ...head,
        kind: 'event',
        event: { type: 'message.delta', channel: 'answer', text: 'x' },
      }),
    ];

    expect(olds.map((one) => decodeServerFrame(one).ok)).toEqual([true, true, true]);
  });

  it('新事件对旧端只是未知类型：逃生舱包住后再编码，与线上原样逐字节一致', () => {
    const payload = { type: 'tool.progress', callId: 'c-1', text: '› 12 passed' };
    const wire = line({ ...head, kind: 'event', event: payload });
    // 旧端不认识这个类型，于是它解出来的就是逃生舱分支；中转回去不得磨掉任何东西。
    const asOldEnd: EventFrame = {
      ...head,
      kind: 'event',
      event: unknownAgentEvent('tool.progress', payload),
    };

    expect(encodeFrame(asOldEnd)).toBe(wire);
  });

  it('旧端把 message.end 也当未知事件，同样原样转发', () => {
    const payload = { type: 'message.end', channel: 'answer' };
    const wire = line({ ...head, kind: 'event', event: payload });
    const asOldEnd: EventFrame = {
      ...head,
      kind: 'event',
      event: unknownAgentEvent('message.end', payload),
    };

    expect(encodeFrame(asOldEnd)).toBe(wire);
  });
});
