/**
 * 增补十二 · 团队成员的三类事件（`topos-team-runtime` tasks §11）。
 *
 * 成员是一个以 `role: 'member'` 身份跑起来的 agent——自己的会话日志、按它的专家
 * 白名单裁出来的工具面。它跑起来之后界面上必须看得见，否则用户只看到一条工作项
 * 自己变了颜色。这组用例守的就是「界面必须回答的三个问题」：
 * **谁在干**（成员名 + 专家）、**干什么**（任务 + 挂在哪一项上）、**回来没有**（状态 + 结论）。
 *
 * 四件事必须同时成立，缺一条这次增补就不该发生：
 *
 *  1. **三类而不是一类**：开始 / 状态变更 / 报告。合成一个「成员事件」再靠字段缺省
 *     区分，界面就得先猜这一帧说的是哪件事——猜错的代价是把一份结论渲染成一次启动。
 *  2. **成员挂得上工作项**。每一帧都自带成员名与工作项标识，中途接入的消费者
 *     不必从到达顺序或标识前缀去反推同一份关系。
 *  3. **中间过程不上线**。与子代理同一条裁决：成员天生是并发的（团长在标了
 *     `parallelChildren` 的父项下同时派活），把它们的消息搬进同一条帧流，
 *     「同一通道任一时刻至多一个未结束文本段」这条协议约定当场破掉。
 *  4. 它属**次版本**增补：老端把三个新类型当未知，经 `$unknown` 原样接住并降级，
 *     且解码器没有因此多出任何新的必填校验。
 */
import { describe, expect, it } from 'vitest';

import { decodeServerFrame, encodeFrame } from '@/protocol/codec';
import { AGENT_EVENT_TYPES, isAgentEventType, unknownAgentEvent } from '@/protocol/events';
import type { EventFrame } from '@/protocol/frames';
import {
  MEMBER_VIEW_STATUSES,
  memberProgressEvent,
  memberReportEvent,
  memberStartedEvent,
  memberStatusEvent,
} from '@/protocol/member';
import type { MemberEvent, MemberStartedEvent } from '@/protocol/member';
import { PROTOCOL_MAJOR_VERSION, PROTOCOL_MINOR_VERSION } from '@/protocol/version';

const head = { v: PROTOCOL_MAJOR_VERSION, runId: 'run-1', seq: 1, ts: 1 } as const;

const line = (raw: Record<string, unknown>): string => JSON.stringify(raw);

const frameOf = (event: MemberEvent): EventFrame => ({ ...head, kind: 'event', event });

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
const roundTrip = (event: MemberEvent): unknown => eventOf(encodeFrame(frameOf(event)));

describe('三类事件 · 编解码往返', () => {
  it('开始事件同时带得动成员名、专家、任务与它挂着的工作项', () => {
    const event = memberStartedEvent({
      member: '排版',
      workItemId: 'w-7',
      expert: 'writer',
      task: '把三家端点的限流口径写成一页对照表',
    });

    // 四个字段各答一个问题：谁在干（成员名 + 专家）、干什么（任务）、挂哪儿（工作项）。
    expect(roundTrip(event)).toEqual({
      type: 'member.started',
      member: '排版',
      workItemId: 'w-7',
      expert: 'writer',
      task: '把三家端点的限流口径写成一页对照表',
    });
    expect(isAgentEventType('member.started')).toBe(true);
  });

  it('开始事件记录这次实际采用的运行环境，旧事件仍可缺席', () => {
    const event = memberStartedEvent({
      member: '幻灯片开发',
      workItemId: 'w-8',
      expert: 'slide-developer',
      task: '生成演示文稿',
      execution: { kind: 'local-cli', provider: 'claude-code' },
    });

    expect(roundTrip(event)).toMatchObject({
      type: 'member.started',
      execution: { kind: 'local-cli', provider: 'claude-code' },
    });
    // 这一格是次版本 30 的增补；号码本身由 increments.test.ts 单独钉住。
    expect(PROTOCOL_MINOR_VERSION).toBeGreaterThanOrEqual(30);
    expect(
      memberStartedEvent({ member: '旧成员', workItemId: 'w-old', expert: 'writer', task: '写' }),
    ).not.toHaveProperty('execution');
  });

  it('状态变更事件带得动终态与一句可读的原因', () => {
    const event = memberStatusEvent({
      member: '排版',
      workItemId: 'w-7',
      status: 'interrupted',
      reason: '团长在第 2 步撤回了这一项',
    });

    expect(roundTrip(event)).toEqual({
      type: 'member.status',
      member: '排版',
      workItemId: 'w-7',
      status: 'interrupted',
      reason: '团长在第 2 步撤回了这一项',
    });
    expect(isAgentEventType('member.status')).toBe(true);
  });

  it('报告事件带得动结论正文与终态', () => {
    const event = memberReportEvent({
      member: '排版',
      workItemId: 'w-7',
      status: 'completed',
      summary: '三家都按分钟窗口计，其中一家把流式与非流式分开计。',
    });

    expect(roundTrip(event)).toEqual({
      type: 'member.report',
      member: '排版',
      workItemId: 'w-7',
      status: 'completed',
      summary: '三家都按分钟窗口计，其中一家把流式与非流式分开计。',
    });
    expect(isAgentEventType('member.report')).toBe(true);
  });

  it('每件事一个判别值，界面不必靠字段缺省去猜这一帧说的是哪件事', () => {
    const types = AGENT_EVENT_TYPES.filter((type) => type.startsWith('member.'));

    expect([...types].sort()).toEqual([
      'member.progress',
      'member.report',
      'member.started',
      'member.status',
    ]);
  });

  /*
   * 进度帧是**一句自成一体的话**，不是一段还没结束的文本：没有"续上一帧"这回事，
   * 后一帧整个替换前一帧。它因此不带 `delta` / `index` 之类的续接字段——
   * 那些字段一旦出现，「同一通道至多一个未结束文本段」就又要开始讨论了。
   */
  it('进度事件只带成员、工作项与一句话，没有任何续接字段', () => {
    const event = memberProgressEvent({
      member: '排版',
      workItemId: 'w-2',
      note: '正在读 packages/topos-core/src/protocol/member.ts',
    });

    expect(roundTrip(event)).toEqual({
      type: 'member.progress',
      member: '排版',
      workItemId: 'w-2',
      note: '正在读 packages/topos-core/src/protocol/member.ts',
    });
  });
});

describe('挂得上工作项 · 谁在干哪一项就在帧里，界面不必反推', () => {
  /**
   * 只靠事件自带的两个字段摆位置：一次都不看到达顺序、不解析标识、
   * 不去别的事件面（工作项增量帧）借关系。摆不出来就说明这次增补的核心断言没成立。
   */
  function crewOf(events: readonly MemberEvent[]): Record<string, readonly string[]> {
    const board: Record<string, string[]> = {};
    for (const event of events) {
      (board[event.workItemId] ??= []).push(event.member);
    }
    return board;
  }

  it('并发跑着的三个成员，光凭帧就分得清谁在哪一项上——两个同时挂在一项下也分得清', () => {
    const events: readonly MemberEvent[] = [
      memberStartedEvent({ member: '调研', workItemId: 'w-1', expert: 'researcher', task: '查' }),
      memberStartedEvent({ member: '排版', workItemId: 'w-2', expert: 'writer', task: '写' }),
      memberStartedEvent({ member: '复核', workItemId: 'w-2', expert: 'reviewer', task: '审' }),
    ];

    expect(crewOf(events)).toEqual({ 'w-1': ['调研'], 'w-2': ['排版', '复核'] });
  });

  it('状态与报告同样带这两个字段：断线续传后才接上来的消费者一样摆得对位置', () => {
    // 中途接入的消费者压根没见过「排版」的开始事件——只收到这两帧。
    const late: readonly MemberEvent[] = [
      memberStatusEvent({ member: '排版', workItemId: 'w-2', status: 'running' }),
      memberReportEvent({
        member: '排版',
        workItemId: 'w-2',
        status: 'completed',
        summary: '好了',
      }),
    ];

    expect(crewOf(late)).toEqual({ 'w-2': ['排版', '排版'] });
  });

  it('一帧报告就取得到黑板上那条记录的键，不必再多一个"黑板记录标识"字段', () => {
    // 成员的结论落黑板时 `by` 是成员名、`topic` 是工作项标识（tasks §10.1）。
    // 这两个字段本就是每一帧的定位信息，于是界面拿一帧报告就能去黑板取全文。
    const report = memberReportEvent({
      member: '排版',
      workItemId: 'w-2',
      status: 'completed',
      summary: '结论：三家口径不一致。',
    });

    expect({ by: report.member, topic: report.workItemId }).toEqual({ by: '排版', topic: 'w-2' });
  });

  it('定位信息是必填的：少了工作项标识，这一帧在编译期就立不住', () => {
    // 缺了它这一行只能平铺——而"挂得上工作项树"正是本次增补的核心断言。
    // @ts-expect-error 少了 workItemId，这个字面量不是一个合法的开始事件
    const missing: MemberStartedEvent = {
      type: 'member.started',
      member: 'm',
      expert: 'e',
      task: 't',
    };

    expect(Object.hasOwn(missing, 'workItemId')).toBe(false);
  });

  it('层级不在成员这一层表达：帧里既没有父成员标识，也没有第二份深度', () => {
    // 层级本来就在工作项树上；帧里再带一份，就多出一种"对不上"且无人有权裁决的状态。
    const events: readonly MemberEvent[] = [
      memberStartedEvent({ member: '排版', workItemId: 'w-2', expert: 'writer', task: 't' }),
      memberStatusEvent({ member: '排版', workItemId: 'w-2', status: 'running' }),
      memberReportEvent({ member: '排版', workItemId: 'w-2', status: 'completed', summary: 's' }),
    ];

    for (const event of events) {
      expect(
        Object.keys(event).filter((key) => /parent|depth|level|indent|path/i.test(key)),
      ).toEqual([]);
    }
  });
});

describe('中间过程不转发 · 并发成员会把「至多一个未结束文本段」当场破掉', () => {
  /*
   * **这条裁决收窄了，没有取消。**
   *
   * 禁的一直是「把成员的 `message.delta` / `tool.*` 搬上父运行的帧流」：成员天生并发
   * （团长在标了 `parallelChildren` 的父项下同时派活），两个成员各自在 answer 通道上
   * 写，接收方无从分段。
   *
   * 而「用户看不看得见它在干活」是另一件事。`member.progress`（次版本 31）走的是
   * 另一条路：**一句自成一体的短句**，不是未结束的文本段，也不进团长的上下文与黑板。
   * 它补的是实测那一幕——一位跑本机 `claude -p` 的成员跑三十分钟，屏幕上只有一条
   * 绕着卡片跑的光带，而"看不见它在干活"与"它没干活"在那块屏幕上不可分辨。
   *
   * 因此判据从"只有三类"改成**"一类转发都没有"**：这才是那条裁决真正说的话，
   * 而且它对下一个想把成员消息搬上来的人仍然有区分力。
   */
  it('事件面里没有任何转发成员消息或工具调用的类型', () => {
    const forwarded = AGENT_EVENT_TYPES.filter(
      (type) =>
        type.startsWith('member.') &&
        !['started', 'status', 'report', 'progress'].includes(type.slice('member.'.length)),
    );

    expect(forwarded).toEqual([]);
  });

  it('报告只有结论与一个定位符：正文不是无上限地往帧里灌', () => {
    const event = memberReportEvent({
      member: '排版',
      workItemId: 'w-2',
      status: 'completed',
      summary: '结论：三家口径不一致，详见完整对照表。',
      locator: 'sha256:9f2b',
    });

    // 结论照发（界面为了显示一句话不该先付一次取回往返），溢出的完整产出只留定位符。
    expect(roundTrip(event)).toEqual({
      type: 'member.report',
      member: '排版',
      workItemId: 'w-2',
      status: 'completed',
      summary: '结论：三家口径不一致，详见完整对照表。',
      locator: 'sha256:9f2b',
    });
    // 没有溢出就不写这个字段——空字符串会被消费者当成"有个空的产出"。
    expect(
      Object.hasOwn(
        memberReportEvent({ member: 'm', workItemId: 'w-1', status: 'completed', summary: 's' }),
        'locator',
      ),
    ).toBe(false);
  });
});

describe('闭集与不透明字符串的分界', () => {
  it('状态是闭集：界面必须按它分支，转圈 / 打勾 / 红叉 / 灰掉是四种渲染', () => {
    // interrupted 与 failed 必须分开：被团长叫停不是一次失败，并成一个"没成功"，
    // 界面就会把一次编排决定报成故障。
    expect([...MEMBER_VIEW_STATUSES]).toEqual(['running', 'completed', 'failed', 'interrupted']);
  });

  it('专家名是不透明字符串：部署方多配一个专家不该让整条帧被拒', () => {
    const event = memberStartedEvent({
      member: '排版',
      workItemId: 'w-2',
      expert: '本端从没听说过的专家',
      task: 't',
    });

    expect(roundTrip(event)).toMatchObject({ expert: '本端从没听说过的专家' });
  });

  it('原因是给人读的一句话，不是枚举——崩溃、超预算、被撤回没有共同的闭集', () => {
    const failed = memberStatusEvent({
      member: '排版',
      workItemId: 'w-2',
      status: 'failed',
      reason: '成员会话在第 3 步抛出：ENOSPC',
    });

    expect(roundTrip(failed)).toMatchObject({ reason: '成员会话在第 3 步抛出：ENOSPC' });
    // 正常收尾没有原因可说，就不写这个字段。
    expect(
      Object.hasOwn(
        memberStatusEvent({ member: 'm', workItemId: 'w-1', status: 'completed' }),
        'reason',
      ),
    ).toBe(false);
  });
});

describe('属次版本增补 · 老端安全降级', () => {
  it('三类事件对老端都只是未知类型：逃生舱包住后再编码，与线上逐字节一致', () => {
    const payloads = [
      { type: 'member.started', member: '排版', workItemId: 'w-2', expert: 'writer', task: 't' },
      { type: 'member.status', member: '排版', workItemId: 'w-2', status: 'failed', reason: 'r' },
      {
        type: 'member.report',
        member: '排版',
        workItemId: 'w-2',
        status: 'completed',
        summary: 's',
      },
    ];

    for (const payload of payloads) {
      const wire = line({ ...head, kind: 'event', event: payload });
      const asOldEnd: EventFrame = {
        ...head,
        kind: 'event',
        event: unknownAgentEvent(payload.type, payload),
      };

      // 这才是"新增事件只算次版本"的全部依据：老端不认识它，但既不拒帧也不磨掉载荷。
      // 降级方向是"看不见成员这一层"，而不是"整条连接死掉"。
      expect(encodeFrame(asOldEnd)).toBe(wire);
      expect(decodeServerFrame(wire).ok).toBe(true);
    }
  });

  it('增补没给解码器加任何新的必填校验：字段残缺、字段多余的新帧照收不误', () => {
    const wires = [
      line({ ...head, kind: 'event', event: { type: 'member.started' } }),
      line({ ...head, kind: 'event', event: { type: 'member.status' } }),
      line({ ...head, kind: 'event', event: { type: 'member.report' } }),
      // 连"本端不认识的字段"也不该拒——未知字段一律忽略，这条是逃生舱的另一半。
      line({
        ...head,
        kind: 'event',
        event: { type: 'member.started', member: 'm', hunch: true, status: '未来才有的状态' },
      }),
    ];

    expect(wires.map((wire) => decodeServerFrame(wire).ok)).toEqual([true, true, true, true]);
  });
});
