/**
 * 两条传输共用的**帧剧本**。
 *
 * 剧本单独成模块，是为了让 tasks 2.3 那句"帧结构与同进程一致"能被**证明**
 * 而不是被声称：同一份剧本从同进程和 stdio 各走一遍，收到的两串帧逐字段深比对。
 * 若剧本各写一份，两边就会各自演化，比对也就失去意义。
 *
 * 时间戳固定：`ts` 是发送端盖的，不固定就没法做结构相等的比对，
 * 而"除了时间戳都一样"是一句留有余地的话——余地正是 bug 藏身的地方。
 */
import { PROTOCOL_MAJOR_VERSION, createServerJournal } from '@topos/core/protocol';
import type { ServerFrame } from '@topos/core/protocol';

export const FIXED_TS = 1_700_000_000_000;
export const SCRIPT_RUN_ID = 'script-run';

export const SCRIPT_NAMES = ['scenario', 'probes'] as const;
export type ScriptName = (typeof SCRIPT_NAMES)[number];

export function isScriptName(value: string | undefined): value is ScriptName {
  return value !== undefined && (SCRIPT_NAMES as readonly string[]).includes(value);
}

/**
 * 一次普通运行：开场、两个并发工具交错、正式回答与思考各一段、收尾。
 *
 * 工具事件**刻意交错**（A 开始 → B 开始 → B 结束 → A 结束），因为那是并行执行下
 * 的常态，也是渲染层最容易写错的形状。
 */
function scenarioFrames(): readonly ServerFrame[] {
  const journal = createServerJournal({ runId: SCRIPT_RUN_ID, now: () => FIXED_TS });
  return [
    journal.event({ type: 'run.started', runId: SCRIPT_RUN_ID, sessionId: 'sess-1' }),
    journal.event({
      type: 'tool.started',
      callId: 'call-a',
      kind: 'read',
      name: 'fs.read',
      input: { path: 'a.txt' },
    }),
    journal.event({
      type: 'tool.started',
      callId: 'call-b',
      kind: 'search',
      name: 'grep',
      input: 'confine',
    }),
    journal.event({
      type: 'message.delta',
      channel: 'reasoning',
      text: '先看文件',
      messageId: 'm-r',
    }),
    journal.event({
      type: 'tool.finished',
      callId: 'call-b',
      kind: 'search',
      name: 'grep',
      status: 'ok',
      durationMs: 45,
    }),
    journal.event({ type: 'message.delta', channel: 'answer', text: '结论：', messageId: 'm-1' }),
    journal.event({
      type: 'tool.finished',
      callId: 'call-a',
      kind: 'read',
      name: 'fs.read',
      status: 'ok',
      durationMs: 12,
    }),
    journal.event({ type: 'message.delta', channel: 'answer', text: '没问题。', messageId: 'm-1' }),
    journal.event({
      type: 'notice',
      level: 'warn',
      message: '端点降级为无缓存模式',
      code: 'topos.cache.off',
    }),
    journal.event({
      type: 'run.finished',
      status: 'ok',
      usage: {
        inputTokens: 120,
        outputTokens: 34,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        turns: 2,
        wallMs: 987,
      },
    }),
  ];
}

/**
 * 编解码探针帧。三帧各盯一件**只有真编解码才做得到**的事，详见 `codec-conformance.ts`。
 *
 * 这三帧不能用 `createServerJournal` 造：它们本来就是**不合法或本端不认识**的形状，
 * 而 journal 只会造合法帧。这里直接手写线上对象。
 */
function probeFrames(): readonly ServerFrame[] {
  const base = { v: PROTOCOL_MAJOR_VERSION, runId: SCRIPT_RUN_ID, ts: FIXED_TS } as const;
  return [
    // ① 本端不认识的事件类型 → 必须被归一化进逃生舱。
    { ...base, seq: 1, kind: 'event', event: { type: 'plugin.custom', payload: { anything: 1 } } },
    // ② 主版本 +1 → 必须整帧拒收，走解码失败通道。
    {
      ...base,
      v: PROTOCOL_MAJOR_VERSION + 1,
      seq: 2,
      kind: 'event',
      event: { type: 'notice', level: 'info', message: '来自未来的帧' },
    },
    // ③ 值为 undefined 的可选字段 → JSON 编码后必须消失。
    {
      ...base,
      seq: 3,
      kind: 'event',
      event: { type: 'notice', level: 'info', message: '原始', code: undefined },
    },
  ] as unknown as readonly ServerFrame[];
}

export function framesOf(script: ScriptName): readonly ServerFrame[] {
  return script === 'probes' ? probeFrames() : scenarioFrames();
}
