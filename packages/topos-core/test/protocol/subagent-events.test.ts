/**
 * 增补九 · 子代理的三类事件（`topos-subagent` tasks §4）。
 *
 * 四件事必须同时成立，缺一条这次增补就不该发生：
 *
 *  1. **三类而不是一类**：开始 / 状态变更 / 报告。合成一个「子代理事件」再靠字段
 *     缺省区分，界面就得先猜这一帧说的是哪件事——而猜错的代价是把一份结论
 *     渲染成一次启动。
 *  2. **层级在帧里**。父子关系是发送侧已经知道的事实（深度上限就是按它强制的），
 *     让每个消费者从时间顺序或标识前缀去反推，等于让同一份关系有 N 种解释。
 *  3. **中间过程不上线**。子代理的全部意义是上下文防火墙；把它的消息与工具事件
 *     搬进同一条帧流，等于在传输层把那堵墙拆了。
 *  4. 它属**次版本**增补：老端把三个新类型当未知，经 `$unknown` 原样接住并降级，
 *     且解码器没有因此多出任何新的必填校验。
 */
import { describe, expect, it } from 'vitest';

import { decodeServerFrame, encodeFrame } from '@/protocol/codec';
import { AGENT_EVENT_TYPES, isAgentEventType, unknownAgentEvent } from '@/protocol/events';
import type { EventFrame } from '@/protocol/frames';
import {
  SUBAGENT_VIEW_MODES,
  SUBAGENT_VIEW_STATUSES,
  isRootSubagent,
  subagentReportEvent,
  subagentStartedEvent,
  subagentStatusEvent,
} from '@/protocol/subagent';
import type { SubagentEvent } from '@/protocol/subagent';
import { PROTOCOL_MAJOR_VERSION } from '@/protocol/version';

const head = { v: PROTOCOL_MAJOR_VERSION, runId: 'run-1', seq: 1, ts: 1 } as const;

const line = (raw: Record<string, unknown>): string => JSON.stringify(raw);

const frameOf = (event: SubagentEvent): EventFrame => ({ ...head, kind: 'event', event });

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

/** 往返一趟：编成线上字节再解回来，用来钉住"帧里带得动"这件事。 */
const roundTrip = (event: SubagentEvent): unknown => eventOf(encodeFrame(frameOf(event)));

describe('三类事件 · 编解码往返', () => {
  it('开始事件带得动专家、形态与任务，且是协议已定义的类型而非逃生舱', () => {
    const event = subagentStartedEvent({
      id: 'sa-1',
      expert: 'researcher',
      mode: 'one-shot',
      task: '把三家端点的限流口径查清楚',
    });

    expect(roundTrip(event)).toEqual({
      type: 'subagent.started',
      id: 'sa-1',
      expert: 'researcher',
      mode: 'one-shot',
      task: '把三家端点的限流口径查清楚',
    });
    expect(isAgentEventType('subagent.started')).toBe(true);
  });

  it('状态变更事件带得动终态与一句可读的原因', () => {
    const event = subagentStatusEvent({
      id: 'sa-1',
      status: 'interrupted',
      reason: '用户在飞行途中叫停',
    });

    expect(roundTrip(event)).toEqual({
      type: 'subagent.status',
      id: 'sa-1',
      status: 'interrupted',
      reason: '用户在飞行途中叫停',
    });
    expect(isAgentEventType('subagent.status')).toBe(true);
  });

  it('报告事件带得动结论正文与终态', () => {
    const event = subagentReportEvent({
      id: 'sa-1',
      status: 'completed',
      summary: '三家都按分钟窗口计，其中一家把流式与非流式分开计。',
    });

    expect(roundTrip(event)).toEqual({
      type: 'subagent.report',
      id: 'sa-1',
      status: 'completed',
      summary: '三家都按分钟窗口计，其中一家把流式与非流式分开计。',
    });
    expect(isAgentEventType('subagent.report')).toBe(true);
  });

  it('三类是三类：分别是三个判别值，界面不必靠字段缺省去猜这一帧说的是哪件事', () => {
    const types = AGENT_EVENT_TYPES.filter((type) => type.startsWith('subagent.'));

    expect([...types].sort()).toEqual(['subagent.report', 'subagent.started', 'subagent.status']);
  });
});

describe('层级可渲染 · 父子关系在帧里，界面不必反推', () => {
  /**
   * 只靠事件自带的 `parentId` 摆位置：一次都不看到达顺序、不解析标识、
   * 不去别的事件面（工作项树）借关系。摆不出来就说明这次增补的核心断言没成立。
   */
  function placeOf(events: readonly SubagentEvent[]): Record<string, readonly string[]> {
    const tree: Record<string, string[]> = { $root: [] };
    for (const event of events) {
      const under = event.parentId ?? '$root';
      (tree[under] ??= []).push(event.id);
    }
    return tree;
  }

  it('一层套一层的三个子代理，光凭帧就摆得出树，且根挂在运行本身而不是另一个子代理下', () => {
    const events: readonly SubagentEvent[] = [
      subagentStartedEvent({ id: 'sa-1', expert: 'planner', mode: 'continuable', task: '定方案' }),
      subagentStartedEvent({
        id: 'sa-2',
        parentId: 'sa-1',
        expert: 'researcher',
        mode: 'one-shot',
        task: '查端点',
      }),
      subagentStartedEvent({
        id: 'sa-3',
        parentId: 'sa-1',
        expert: 'reviewer',
        mode: 'one-shot',
        task: '审方案',
      }),
    ];

    expect(placeOf(events)).toEqual({ $root: ['sa-1'], 'sa-1': ['sa-2', 'sa-3'] });
    expect(events.map(isRootSubagent)).toEqual([true, false, false]);
  });

  it('"根子代理"只有一种写法：不带 parentId——连"键在但值为空"都不许有', () => {
    const root = subagentStartedEvent({
      id: 'sa-1',
      expert: 'planner',
      mode: 'one-shot',
      task: '定方案',
    });

    // 两种写法各造一个值，消费者就得挑一个去比，而"该跟哪个比"没有正确答案。
    // 因此断言到字节：`null` 与显式的 undefined 一起被挡在线上之外。
    expect(Object.hasOwn(root, 'parentId')).toBe(false);
    expect(encodeFrame(frameOf(root))).toBe(
      line({
        ...head,
        kind: 'event',
        event: {
          type: 'subagent.started',
          id: 'sa-1',
          expert: 'planner',
          mode: 'one-shot',
          task: '定方案',
        },
      }),
    );
  });

  it('状态与报告同样带父标识：断线续传后才接上来的消费者一样摆得对位置', () => {
    // 中途接入的消费者压根没见过 sa-2 的开始事件——只收到这两帧。
    const late: readonly SubagentEvent[] = [
      subagentStatusEvent({ id: 'sa-2', parentId: 'sa-1', status: 'running' }),
      subagentReportEvent({ id: 'sa-2', parentId: 'sa-1', status: 'completed', summary: '好了' }),
    ];

    expect(placeOf(late)).toEqual({ $root: [], 'sa-1': ['sa-2', 'sa-2'] });
    expect(late.every((event) => !isRootSubagent(event))).toBe(true);
  });

  it('层级只由父标识表达，帧里没有第二份"深度"——两份就有对不上的第三种状态', () => {
    const events: readonly SubagentEvent[] = [
      subagentStartedEvent({ id: 'sa-1', expert: 'planner', mode: 'one-shot', task: 't' }),
      subagentStatusEvent({ id: 'sa-1', status: 'running' }),
      subagentReportEvent({ id: 'sa-1', status: 'completed', summary: 's' }),
    ];

    for (const event of events) {
      expect(Object.keys(event).filter((key) => /depth|level|indent|path/i.test(key))).toEqual([]);
    }
  });
});

describe('中间过程不上线 · 这堵墙不能在传输层被拆掉', () => {
  it('事件面里子代理只有三类，没有任何转发子代理消息或工具调用的类型', () => {
    // 把子代理的中间过程搬上同一条帧流，帧数会随它的步数线性膨胀，而这些帧
    // 对父代理没有意义（它按定义看不到）；更糟的是并发两个子代理时，
    // "同一通道任一时刻至多一个未结束的文本段"这条约定当场破掉。
    const forwarded = AGENT_EVENT_TYPES.filter(
      (type) =>
        type.startsWith('subagent.') &&
        !['started', 'status', 'report'].includes(type.slice('subagent.'.length)),
    );

    expect(forwarded).toEqual([]);
  });

  it('报告只有结论与一个定位符：正文不是无上限地往帧里灌', () => {
    const event = subagentReportEvent({
      id: 'sa-1',
      status: 'completed',
      summary: '结论：三家口径不一致，详见完整对照表。',
      locator: 'sha256:9f2b',
    });

    // 结论照发（子代理的判据本就保证它短），溢出的完整产出只留不透明定位符——
    // 反过来只发定位符，界面为了显示一句结论就得先付一次取回往返。
    expect(roundTrip(event)).toEqual({
      type: 'subagent.report',
      id: 'sa-1',
      status: 'completed',
      summary: '结论：三家口径不一致，详见完整对照表。',
      locator: 'sha256:9f2b',
    });
    // 没有溢出就不写这个字段——空字符串会被消费者当成"有个空的产出"。
    expect(
      Object.hasOwn(subagentReportEvent({ id: 'x', status: 'completed', summary: 's' }), 'locator'),
    ).toBe(false);
  });

  /**
   * **报告也带得动专家名**（协议次版本 24）。
   *
   * 它不是为断线续传开的（那条路上 `subagent.started` 早发过一次，缺了只退化成一个
   * 标识）——是为**历史回放**：日志里根本没有 `subagent.started`，`subagent.report`
   * 是唯一投影得出一行子代理的会话事件。这一格不开，历史那张卡永远说不出派的是谁。
   *
   * 断的是"它过得了编码解码这一趟"，不是界面拿它显示成了哪个词。
   */
  it('报告带得上专家名——历史回放里这是唯一说得出"派的是谁"的载体', () => {
    const event = subagentReportEvent({
      id: 'sa-1',
      status: 'completed',
      expert: 'researcher',
      summary: '结论：甲最便宜。',
    });

    expect(roundTrip(event)).toMatchObject({ expert: 'researcher' });
  });

  /**
   * **缺席就是缺席。** 派子代理时本来就可以不点专家（那时是通用子代理），而次版本 24
   * 之前落盘的日志同样没有它。构造器**不许替它写一个空串或占位名**：那两样都会被
   * 下游读成"有个专家，只是名字看不出来"，随后画出一张空标题的卡；而缺席该退到类别词。
   */
  it('没点专家时不写这个键——空串与占位名都会被下游读成"有个没名字的专家"', () => {
    const event = subagentReportEvent({ id: 'x', status: 'completed', summary: 's' });

    expect(Object.hasOwn(event, 'expert')).toBe(false);
  });
});

describe('闭集与不透明字符串的分界', () => {
  it('形态与状态是闭集：界面必须按它们分支，认不出就渲染不了', () => {
    /*
     * 状态决定这一行是转圈、打勾还是红叉。
     *
     * 形态当初立的是"给不给「追问」入口"，而**那套运行干预已经整个撤销**：
     * `continuable` 今天没有生产者，唯一的发送方恒发 `one-shot`（裁决连同「为什么闭集
     * 仍然一格不动」写在 `protocol/subagent.ts` 的 `SUBAGENT_VIEW_MODES` 上）。
     * 这条用例今天钉的因此是**闭集不许被悄悄改小**：协议只增不减，盘上还躺着带
     * `continuable` 的历史帧，划掉它等于让那些帧在新端上解析不过。
     */
    expect([...SUBAGENT_VIEW_MODES]).toEqual(['one-shot', 'continuable']);
    expect([...SUBAGENT_VIEW_STATUSES]).toEqual(['running', 'completed', 'failed', 'interrupted']);
  });

  it('专家名是不透明字符串：多出一个专家不该让整条帧被拒', () => {
    const event = subagentStartedEvent({
      id: 'sa-9',
      expert: '本端从没听说过的专家',
      mode: 'continuable',
      task: 't',
    });

    expect(roundTrip(event)).toMatchObject({ expert: '本端从没听说过的专家' });
  });

  it('原因是给人读的一句话，不是枚举——崩溃、超预算、被叫停没有共同的闭集', () => {
    const failed = subagentStatusEvent({
      id: 'sa-1',
      status: 'failed',
      reason: '子会话在第 3 步抛出：ENOSPC',
    });

    expect(roundTrip(failed)).toMatchObject({ reason: '子会话在第 3 步抛出：ENOSPC' });
    // 正常收尾没有原因可说，就不写这个字段。
    expect(Object.hasOwn(subagentStatusEvent({ id: 'sa-1', status: 'completed' }), 'reason')).toBe(
      false,
    );
  });
});

describe('属次版本增补 · 老端安全降级', () => {
  it('三类事件对老端都只是未知类型：逃生舱包住后再编码，与线上逐字节一致', () => {
    const payloads = [
      { type: 'subagent.started', id: 'sa-1', expert: 'researcher', mode: 'one-shot', task: 't' },
      { type: 'subagent.status', id: 'sa-1', parentId: 'sa-0', status: 'failed', reason: 'r' },
      { type: 'subagent.report', id: 'sa-1', status: 'completed', summary: 's' },
    ];

    for (const payload of payloads) {
      const wire = line({ ...head, kind: 'event', event: payload });
      const asOldEnd: EventFrame = {
        ...head,
        kind: 'event',
        event: unknownAgentEvent(payload.type, payload),
      };

      // 这才是"新增事件只算次版本"的全部依据：老端不认识它，但既不拒帧也不磨掉载荷。
      expect(encodeFrame(asOldEnd)).toBe(wire);
      expect(decodeServerFrame(wire).ok).toBe(true);
    }
  });

  it('增补没给解码器加任何新的必填校验：字段残缺、字段多余的新帧照收不误', () => {
    const wires = [
      line({ ...head, kind: 'event', event: { type: 'subagent.started' } }),
      line({ ...head, kind: 'event', event: { type: 'subagent.status' } }),
      line({ ...head, kind: 'event', event: { type: 'subagent.report' } }),
      // 连"本端不认识的字段"也不该拒——未知字段一律忽略，这条是逃生舱的另一半。
      line({
        ...head,
        kind: 'event',
        event: { type: 'subagent.started', id: 'sa-1', hunch: true, mode: '未来才有的形态' },
      }),
      // 老端发来的、还没有父标识概念的帧，同样照收。
      line({ ...head, kind: 'event', event: { type: 'subagent.report', id: 'sa-1' } }),
    ];

    expect(wires.map((wire) => decodeServerFrame(wire).ok)).toEqual([true, true, true, true, true]);
  });
});
