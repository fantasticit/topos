/**
 * **历史会话里的子代理**：`subagent.report` 这条会话事件的重放投影规则。
 *
 * ## 它补的是哪个洞
 *
 * 三个 `subagent.*` 是 agent 事件，**跑完就散、一个字都不落盘**。于是重开应用、
 * 从侧栏点开昨天那条对话时，屏幕上只有一张 `subagent_start` 的工具卡，没有子代理
 * ——而"报告可疑时回头查它是怎么得出来的"这件事**最常发生在事后**。没有这条规则，
 * 那个只读入口只在"窗口还没关"时存在。
 *
 * 日志里真正躺着的只有一条：`subagent.report`（协议次版本 9 立的会话事件，14 给它
 * 增补了 `expert`）。本文件钉的就是"从这一条能投影出什么、以及**不许投影出什么**"。
 *
 * ## 判据落在字段的来路上，不落在文案上
 *
 * 「投影不得凭空拼接」在这里是硬约束：日志答不出来的东西（任务说明、开始时刻、
 * 层级），投影一个字都不许补。所以下面每一条断言问的都是同一个问题——**这个值是
 * 从日志里搬来的，还是编出来的**。
 */
import { describe, expect, it } from 'vitest';

import { replayEvents } from '@/session/replay';
import type { SessionEvent, SubagentReportEvent } from '@/session/types';
import type { StoredRecord } from '@/store/types';
import {
  TOOL_PRESENTATION_COMPLETED_TYPE,
  TOOL_PRESENTATION_PENDING_TYPE,
  TOOL_PRESENTATION_RECEIPT_TYPE,
  toolPresentationReceiptOf,
  toolPresentationReceiptPayload,
} from '@/protocol/tool-presentation';
import { digestOf } from '@/session/provenance';

function recorded(events: readonly SessionEvent[]): readonly StoredRecord<SessionEvent>[] {
  return events.map((value, offset) => ({ seq: offset + 1, value }));
}

const SUBAGENT_ID = 'e3c80b25-52c0-49c6-a55b-45bd7c0750b9';
const SESSION_ID = '7f1c0b52-2f2e-4a5b-9d3c-6a0e1b2c3d4e';

/**
 * 报告能带的**全部**终态（`SubagentReportEvent.status`）。
 *
 * 写成一张表而不是只造一份 `completed` 的夹具：只有一种取值的时候，"原样搬运"与
 * "写死成 `completed`"这两种实现在用例眼里一模一样。
 */
const TERMINAL_STATUSES = ['completed', 'failed', 'interrupted'] as const;

/**
 * 一条**真实形状**的报告事件：正文是 `renderSubagentReport` 拼出来的全文
 * （包裹说明 + 结论），那正是当初进模型上下文的那一段。
 */
const REPORT_TEXT = [
  `子代理 #${SUBAGENT_ID} 已完成，以下是它的报告（只有结论，它的中间过程不在这里）：`,
  '三家里最便宜的是甲。',
].join('\n');

const REPORT: SubagentReportEvent = {
  type: 'subagent.report',
  text: REPORT_TEXT,
  subagentId: SUBAGENT_ID,
  status: 'completed',
  expert: 'researcher',
};

const HISTORY: readonly SessionEvent[] = [
  { type: 'session.started', sessionId: SESSION_ID },
  { type: 'user.message', text: '查一下竞品定价' },
  {
    type: 'assistant.message',
    text: '',
    toolCalls: [{ callId: 'c1', name: 'subagent_start', input: { expert: 'researcher' } }],
  },
  { type: 'tool.result', callId: 'c1', name: 'subagent_start', output: '已派出', isError: false },
  REPORT,
];

/**
 * 投影出来的子代理事件。**不是"找一条 notice"**——它必须是真的那个事件类型。
 *
 * 摊成 `Record` 是为了让下面那几条"没写这个键"的断言问得出口：`Object.hasOwn` 要的是
 * 一个对象而不是一个判别联合，而**缺席与写了个 `undefined` 在类型上分不开、在盘上
 * 分得开**——这一整组用例问的正是后者。展开只复制自有可枚举属性，`hasOwn` 的答案
 * 与对着原对象问一字不差。
 */
function subagentEvents(events: readonly SessionEvent[]): readonly Record<string, unknown>[] {
  return replayEvents(recorded(events))
    .filter((event) => event.type === 'subagent.report')
    .map((event) => ({ ...event }) as Record<string, unknown>);
}

describe('日志里的一份子代理报告', () => {
  it('投影成一条子代理事件，而不是继续降级成一条只写着事件类型的提示', () => {
    const events = replayEvents(recorded(HISTORY));

    expect(subagentEvents(HISTORY)).toHaveLength(1);
    /*
     * 同一条断言的另一半：**它不再落进兜底那一支**。只断"有一条子代理事件"的话，
     * 一个既投影子代理、又照旧补一条 `topos.replay.subagent.report` 提示的实现
     * 也能过——而那条提示在界面上是被静音的噪音（`notice-fields.ts`）。
     */
    expect(
      events.filter(
        (event) => event.type === 'notice' && event.code === 'topos.replay.subagent.report',
      ),
    ).toHaveLength(0);
  });

  /**
   * **标识是子代理自己的，不是会话的。**
   *
   * 界面按这个标识拼出子代理那条日志叫什么（`childSessionIdOf(父会话, 子代理)`）。
   * 拼错一段的后果不是报错，是那个只读入口安静地指到一条不存在的会话——屏幕上只写
   * 「尚未留下记录」。把会话标识错当成子代理标识时，用户点开会读到他此刻正看着的
   * 这一屏。
   */
  it('带的是日志里那个子代理标识，不是会话标识', () => {
    const [report] = subagentEvents(HISTORY);

    expect(report?.id).toBe(SUBAGENT_ID);
    expect(report?.id).not.toBe(SESSION_ID);
  });

  it('终态与报告正文原样搬运——正文是当初进模型上下文的那一段全文', () => {
    const [report] = subagentEvents(HISTORY);

    expect(report?.status).toBe('completed');
    /*
     * **不许在这里把包裹说明剥掉**。日志里没有第二份"只有结论"的正文（会话事件上
     * 根本没有 `summary` 这个字段），要剥就只能解析包裹的格式——那是在猜，而猜错
     * 一次，屏幕上那句话就不再是当初模型读到的那句。
     */
    expect(report?.summary).toBe(REPORT_TEXT);
  });

  /**
   * **终态是搬来的，不是写死的。**
   *
   * 变异检验逼出来的一条：夹具只有 `completed` 的时候，把投影里的 `status` 换成写死
   * 的 `'completed'`，这份用例连同界面那一份**一条都不红**。而后果很具体——一次
   * `failed` / `interrupted` 的历史子代理会在卡上显示成已完成，且 `subagent.status`
   * 那条 agent 事件不落盘，屏幕上没有第二处说得出真相。
   */
  it('三种终态各自原样搬运，没有一种被写死成已完成', () => {
    const statuses = TERMINAL_STATUSES.map(
      (status) => subagentEvents([{ ...REPORT, status }])[0]?.status,
    );

    expect(statuses).toEqual([...TERMINAL_STATUSES]);
  });

  it('发生过溢出时把定位符带上——它是回读完整产出的唯一路径', () => {
    const [report] = subagentEvents([{ ...REPORT, locator: 'blob-1' }]);

    expect(report?.locator).toBe('blob-1');
    // 没溢出就**不写这个键**：空串会被下游读成"有个空产出"，随后画出一个点开是空的入口。
    expect(Object.hasOwn(subagentEvents(HISTORY)[0] ?? {}, 'locator')).toBe(false);
  });

  /**
   * **专家名照搬**（协议次版本 24 给线上的 `SubagentReportEvent` 开了这一格）。
   *
   * 在此之前这是本文件明写过的一条缺口：日志里有 `expert`（会话事件那一侧的次版本 14
   * 补的），线上契约里没有，于是历史那张卡只能退到类别词——一条历史里派过两位专家时，
   * 两张卡靠报告正文区分，不靠名字（`topos-subagent-dispatch-review` D7 记下的代价）。
   *
   * 断的是"这个值是从日志里搬来的"：换一个专家名，投影出来的就得跟着变。写死成
   * `'researcher'` 的实现在只有一份夹具时看不出区别，因此这里造两份。
   */
  it('专家名原样搬运，不是写死的一个名字', () => {
    const experts = ['researcher', 'reviewer'].map(
      (expert) => subagentEvents([{ ...REPORT, expert }])[0]?.expert,
    );

    expect(experts).toEqual(['researcher', 'reviewer']);
  });
});

describe('工具展示描述的历史重放', () => {
  it('物化未完成时隐藏原事实，只暴露会话级恢复状态', () => {
    const uiPresentation = { title: '连接外部服务', tone: 'indigo', icon: 'plug' } as const;
    const descriptorDigest = digestOf({
      owner: '@fixture/tool-owner',
      toolName: 'opaque-tool-name',
      uiPresentation,
    });
    const message: SessionEvent = {
      type: 'assistant.message',
      toolCalls: [{ callId: 'c-pending', name: 'opaque-tool-name' }],
    };
    const events = replayEvents(
      recorded([
        message,
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_PENDING_TYPE,
          payload: {
            type: TOOL_PRESENTATION_PENDING_TYPE,
            targetDigest: digestOf(message),
            calls: [
              {
                callId: 'c-pending',
                toolName: 'opaque-tool-name',
                owner: '@fixture/tool-owner',
                uiPresentation,
                descriptorDigest,
              },
            ],
          },
        },
      ]),
    );

    expect(events.some((event) => event.type === 'tool.started')).toBe(false);
    expect(
      events.filter(
        (event) => event.type === 'notice' && event.code === 'topos.replay.materialization-pending',
      ),
    ).toHaveLength(1);
    expect(
      events.some(
        (event) =>
          event.type === 'notice' &&
          event.code === `topos.replay.${TOOL_PRESENTATION_PENDING_TYPE}`,
      ),
    ).toBe(false);
  });

  it('完成标记到齐后投影原事实与回执，内部阶段标记不进入 transcript', () => {
    const uiPresentation = { title: '连接外部服务', tone: 'indigo', icon: 'plug' } as const;
    const descriptorDigest = digestOf({
      owner: '@fixture/tool-owner',
      toolName: 'opaque-tool-name',
      uiPresentation,
    });
    const message: SessionEvent = {
      type: 'assistant.message',
      toolCalls: [{ callId: 'c-complete', name: 'opaque-tool-name' }],
    };
    const events = replayEvents(
      recorded([
        message,
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_PENDING_TYPE,
          payload: {
            type: TOOL_PRESENTATION_PENDING_TYPE,
            targetDigest: digestOf(message),
            calls: [
              {
                callId: 'c-complete',
                toolName: 'opaque-tool-name',
                owner: '@fixture/tool-owner',
                uiPresentation,
                descriptorDigest,
              },
            ],
          },
        },
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_RECEIPT_TYPE,
          payload: toolPresentationReceiptPayload({
            callId: 'c-complete',
            toolName: 'opaque-tool-name',
            owner: '@fixture/tool-owner',
            uiPresentation,
            descriptorDigest,
            targetSeq: 1,
            targetDigest: digestOf(message),
          }),
        },
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_COMPLETED_TYPE,
          payload: { type: TOOL_PRESENTATION_COMPLETED_TYPE, pendingSeq: 2 },
        },
      ]),
    );

    expect(events.filter((event) => event.type === 'tool.started')).toHaveLength(1);
    expect(events.map(toolPresentationReceiptOf).filter(Boolean)).toHaveLength(1);
    expect(
      events.some(
        (event) =>
          event.type === 'notice' &&
          (event.code === `topos.replay.${TOOL_PRESENTATION_PENDING_TYPE}` ||
            event.code === `topos.replay.${TOOL_PRESENTATION_COMPLETED_TYPE}`),
      ),
    ).toBe(false);
  });

  it('校验追加回执绑定后恢复所有者展示数据，不改原工具调用', () => {
    const uiPresentation = {
      title: '连接外部服务',
      tone: 'indigo',
      icon: 'plug',
    } as const;
    const message: SessionEvent = {
      type: 'assistant.message',
      toolCalls: [{ callId: 'c-presented', name: 'opaque-tool-name' }],
    };
    const owner = '@fixture/tool-owner';
    const descriptorDigest = digestOf({
      owner,
      toolName: 'opaque-tool-name',
      uiPresentation,
    });
    const pending: SessionEvent = {
      type: 'extension',
      extType: TOOL_PRESENTATION_PENDING_TYPE,
      payload: {
        type: TOOL_PRESENTATION_PENDING_TYPE,
        targetDigest: digestOf(message),
        calls: [
          {
            callId: 'c-presented',
            toolName: 'opaque-tool-name',
            owner,
            uiPresentation,
            descriptorDigest,
          },
        ],
      },
    };
    const events = replayEvents(
      recorded([
        message,
        pending,
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_RECEIPT_TYPE,
          payload: toolPresentationReceiptPayload({
            callId: 'c-presented',
            toolName: 'opaque-tool-name',
            owner,
            uiPresentation,
            descriptorDigest,
            targetSeq: 1,
            targetDigest: digestOf(message),
          }),
        },
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_COMPLETED_TYPE,
          payload: { type: TOOL_PRESENTATION_COMPLETED_TYPE, pendingSeq: 2 },
        },
        {
          type: 'tool.result',
          callId: 'c-presented',
          name: 'opaque-tool-name',
          output: '完成',
        },
      ]),
    );

    expect(events.find((event) => event.type === 'tool.started')).toEqual({
      type: 'tool.started',
      callId: 'c-presented',
      kind: 'other',
      name: 'opaque-tool-name',
    });
    expect(events.map(toolPresentationReceiptOf).filter(Boolean)).toContainEqual({
      callId: 'c-presented',
      uiPresentation,
      owner,
    });

    const mismatched = replayEvents(
      recorded([
        message,
        pending,
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_RECEIPT_TYPE,
          payload: toolPresentationReceiptPayload({
            callId: 'c-presented',
            toolName: 'opaque-tool-name',
            owner,
            uiPresentation,
            descriptorDigest,
            targetSeq: 1,
            targetDigest: 'not-the-message-digest',
          }),
        },
        {
          type: 'extension',
          extType: TOOL_PRESENTATION_COMPLETED_TYPE,
          payload: { type: TOOL_PRESENTATION_COMPLETED_TYPE, pendingSeq: 2 },
        },
      ]),
    );
    expect(mismatched.map(toolPresentationReceiptOf).filter(Boolean)).toEqual([]);
  });
});

describe('日志答不出来的东西，一个都不补', () => {
  /**
   * **没有层级。** `parentId` 只活在 agent 事件里。补一个"缺席即根子代理"等于替日志
   * 断言"它不是别人派的"，而日志里根本没有这句话。
   */
  it('不写 `parentId`——层级在日志里没有留过痕', () => {
    expect(Object.hasOwn(subagentEvents(HISTORY)[0] ?? {}, 'parentId')).toBe(false);
  });

  /**
   * **没有任务说明、没有开始时刻。** 两样都只在 `subagent.started` 上，而那是一条
   * agent 事件。任何一个默认值（空任务、报告时刻当成起手时刻）都会被用户读成事实。
   */
  it('不写任务说明、不写开始时刻', () => {
    const report = subagentEvents(HISTORY)[0] ?? {};

    expect(Object.hasOwn(report, 'task')).toBe(false);
    expect(Object.hasOwn(report, 'at')).toBe(false);
    expect(Object.hasOwn(report, 'startedAt')).toBe(false);
  });

  /**
   * **老日志里没有专家名，投影就一个字都不补。**
   *
   * 两种来路都是真的：次版本 14 之前落盘的报告压根没有这个字段；派子代理时本来也
   * 可以不点专家（那时是通用子代理）。任何一个默认值——空串、`'unknown'`、拿
   * `subagentId` 顶上——都会被用户读成事实，而正确的降级是界面退到类别词。
   *
   * 这一条是「投影不得凭空拼接」在这次增补上的落点：上面那条"照搬"单独看，一个
   * `expert: event.expert ?? '通用子代理'` 的实现照样全绿。
   */
  it('老日志没有专家名时不补一个默认值——缺席就是缺席', () => {
    // 造的是**真的没有这个键**，不是写了个 `undefined`：盘上那份老日志里它根本不存在，
    // 而这一整组用例问的正是"缺席"与"写了个空值"的分别。
    const legacy = Object.fromEntries(
      Object.entries(REPORT).filter(([key]) => key !== 'expert'),
    ) as SubagentReportEvent;
    const [report] = subagentEvents([legacy]);

    expect(Object.hasOwn(report ?? {}, 'expert')).toBe(false);
    // 另一半：**没有拿别的字段顶替**。空串同样是编出来的——它会让界面画出一张
    // 有专家、但名字读不出来的卡，而那与"没有记录"是两件事。
    expect(report?.expert).toBeUndefined();
  });

  /**
   * **日志里没有报告，就没有子代理。**
   *
   * 少了这一条，上面几条可以被一句"末尾永远补一行子代理"骗过去——而那正是
   * 「投影不得凭空拼接」禁的事。
   */
  it('一条报告都没有的历史里，一个子代理事件都不投影', () => {
    const without = HISTORY.filter((event) => event.type !== 'subagent.report');

    expect(subagentEvents(without)).toHaveLength(0);
  });

  /** 其余认不出的记录**照旧降级**：新增一条规则不该顺手把别人的降级路径拆了。 */
  it('别的会话事件仍然降级成一条带码的提示', () => {
    const events = replayEvents(recorded([{ type: 'system.prompt', text: '你是 Topos。' }]));

    expect(
      events.some(
        (event) => event.type === 'notice' && event.code === 'topos.replay.system.prompt',
      ),
    ).toBe(true);
  });
});
