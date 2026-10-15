/**
 * 协议事件 → 视图事件。
 *
 * 重点在两处**语义不能被磨掉**的地方：伪成功（`max_turns` / `truncated`）
 * 不许并进成功，未知事件不许被悄悄丢掉。翻译层是这两条语义最后一道关口——
 * 过了这里就是渲染，而渲染已经不认识协议了。
 */
import { describe, expect, it } from 'vitest';
import { pluginEventType } from '@topos/plugin-contract';
import { RUN_STATUSES, TOOL_KINDS } from '@topos/core/protocol';
import type { AgentEvent, Usage } from '@topos/core/protocol';

import {
  DETAIL_LIMIT,
  isSuccessOutcome,
  runOutcomeOf,
  summarizeInput,
  translateEvent,
} from '@/view/translate.js';

const USAGE: Usage = {
  inputTokens: 10,
  outputTokens: 20,
  cacheReadTokens: 3,
  cacheWriteTokens: 4,
  turns: 2,
  wallMs: 55,
};

describe('运行结局的映射', () => {
  /**
   * 协议增设 `unknown_stop`（次版本 5）之后，映射表跟着长了一格。
   *
   * 它映到 `unknown` 而不是自成一格，理由是两者说的是同一件事：**这次运行到底
   * 算不算完成，我们不知道**。要紧的不是它叫什么，而是下面两条——
   * 它**不是 `ok`**，且五种非成功结局没有被合并成一个。
   */
  it('每种协议结局各映射到一个呈现结局，且没有一个被当成成功', () => {
    expect(RUN_STATUSES.map(runOutcomeOf)).toEqual([
      'ok',
      'error',
      'interrupted',
      'max-turns',
      'truncated',
      'unknown',
    ]);
    // 非成功的那几种仍然彼此分得开——合并了它们，"没做完"就会读成"做完了"。
    expect(new Set(RUN_STATUSES.slice(1, 5).map(runOutcomeOf)).size).toBe(4);
  });

  it('伪成功不算成功：只有 ok 为真', () => {
    expect(RUN_STATUSES.filter(isSuccessOutcome)).toEqual(['ok']);
  });

  it('本端不认识的结局落到 unknown，而不是被当成 ok', () => {
    expect(runOutcomeOf('someday_new_status' as never)).toBe('unknown');
  });

  it('run.finished 携带的用量原样进摘要', () => {
    expect(
      translateEvent(
        { type: 'run.finished', status: 'max_turns', usage: USAGE },
        { runId: 'run-a' },
      ),
    ).toEqual({
      kind: 'run-finished',
      runId: 'run-a',
      outcome: 'max-turns',
      summary: USAGE,
      detail: undefined,
      code: undefined,
    });
  });

  it('错误结局把错误正文带到呈现层', () => {
    const event: AgentEvent = {
      type: 'run.finished',
      status: 'error',
      usage: USAGE,
      error: { code: 'ENDPOINT_DOWN', message: '端点不可达' },
    };

    expect(translateEvent(event)).toMatchObject({ outcome: 'error', detail: '端点不可达' });
  });
});

describe('工具事件', () => {
  it('协议的每一种工具类别都有对应的呈现类别', () => {
    const categories = TOOL_KINDS.map((kind) => {
      const view = translateEvent({ type: 'tool.started', callId: 'c', kind, name: 'n' });
      return view?.kind === 'tool-started' ? view.category : undefined;
    });

    expect(categories).toEqual([...TOOL_KINDS]);
  });

  it('本端不认识的工具类别落到 other，而不是丢掉这一行', () => {
    const view = translateEvent({
      type: 'tool.started',
      callId: 'c',
      kind: 'quantum' as never,
      name: 'n',
    });

    expect(view).toMatchObject({ kind: 'tool-started', category: 'other' });
  });

  it('结束事件把失败原因带过去，供那一行显示', () => {
    const view = translateEvent({
      type: 'tool.finished',
      callId: 'c',
      kind: 'exec',
      name: 'bash',
      status: 'error',
      durationMs: 9,
      error: { code: 'EXIT_1', message: '退出码 1' },
    });

    expect(view).toEqual({
      kind: 'tool-finished',
      callId: 'c',
      name: 'bash',
      category: 'exec',
      outcome: 'error',
      durationMs: 9,
      detail: '退出码 1',
    });
  });
});

describe('入参摘要', () => {
  it('字符串入参原样保留', () => {
    expect(summarizeInput('confine')).toBe('confine');
  });

  it('有 path / command 时只报短字段，不把 content 糊上工具行', () => {
    expect(summarizeInput({ path: 'a.txt', mode: 'r' })).toBe('a.txt');
    expect(summarizeInput({ path: 'game.html', content: `<html>${'x'.repeat(500)}</html>` })).toBe(
      'game.html',
    );
    expect(summarizeInput({ command: 'node -c game.js' })).toBe('node -c game.js');
  });

  it('没有短字段时丢掉正文类键再 JSON 化', () => {
    expect(summarizeInput({ mode: 'r', flag: true })).toBe('{"mode":"r","flag":true}');
    expect(summarizeInput({ content: 'huge', mode: 'w' })).toBe('{"mode":"w"}');
  });

  it('连续空白压成单个空格——摘要是一行，不是日志', () => {
    expect(summarizeInput('a\n\n  b')).toBe('a b');
  });

  it('超长入参被截断到上限', () => {
    expect(summarizeInput('x'.repeat(500))).toHaveLength(DETAIL_LIMIT);
  });

  it('没有入参时不产出摘要', () => {
    expect(summarizeInput(undefined)).toBeUndefined();
    expect(summarizeInput(null)).toBeUndefined();
  });

  it('循环引用不会把一次渲染变成崩溃', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;

    expect(summarizeInput(cyclic)).toBeUndefined();
  });
});

describe('前向兼容', () => {
  it('未知事件降级成一行提示，而不是被静默丢弃', () => {
    const view = translateEvent({
      type: '$unknown',
      unknownType: 'plugin.custom',
      payload: { type: 'plugin.custom' },
    });

    expect(view).toEqual({
      kind: 'note',
      level: 'info',
      text: '收到本端不认识的事件：plugin.custom',
      code: 'plugin.custom',
    });
  });

  it('通用工具展示回执翻成元数据更新，不冒充未知业务通知', () => {
    const view = translateEvent(
      {
        type: '$unknown',
        unknownType: 'topos.presentation.materialized',
        payload: {
          type: 'topos.presentation.materialized',
          callId: 'synthetic-call',
          runId: 'synthetic-run',
          uiPresentation: {
            title: 'Synthetic title',
            tone: 'neutral',
            icon: 'spark',
          },
        },
      },
      { runId: 'synthetic-run' },
    );

    expect(view).toEqual({
      kind: 'tool-presentation',
      runId: 'synthetic-run',
      callId: 'synthetic-call',
      identity: { title: 'Synthetic title', tone: 'neutral', icon: 'spark' },
    });
  });

  it('思考通道单独成一路，不与正式回答混在一起', () => {
    expect(
      translateEvent({ type: 'message.delta', channel: 'reasoning', text: '嗯', messageId: 'm' }),
    ).toEqual({ kind: 'text', channel: 'reasoning', segmentId: 'm', text: '嗯' });
  });

  it('缺少 messageId 时 segmentId 为空——协议允许，呈现层据此走匿名段路径', () => {
    const view = translateEvent({ type: 'message.delta', channel: 'answer', text: '话' });

    expect(view).toEqual({ kind: 'text', channel: 'answer', segmentId: undefined, text: '话' });
  });

  it('error 事件按错误级别呈现，并带上供程序分支的 code', () => {
    expect(translateEvent({ type: 'error', error: { code: 'X', message: '坏了' } })).toEqual({
      kind: 'note',
      level: 'error',
      text: '坏了',
      code: 'X',
    });
  });

  it('run.started 的运行标识与会话标识各归各位，不互相顶替', () => {
    expect(translateEvent({ type: 'run.started', runId: 'r1', sessionId: 's1' })).toEqual({
      kind: 'run-started',
      runId: 'r1',
      sessionId: 's1',
    });
  });

  it('增补之前版本的 run.started 没有运行标识：按缺省处理，不拿会话标识冒充', () => {
    // 解码器刻意不从帧头补 runId（那会破坏"已知事件原样转发"），
    // 于是旧端发来的这一帧确实没有它——消费者必须按可能缺省处理。
    const legacy = { type: 'run.started', sessionId: 's1' } as unknown as AgentEvent;

    expect(translateEvent(legacy)).toEqual({
      kind: 'run-started',
      runId: undefined,
      sessionId: 's1',
    });
  });

  it('两条增补的事件各有直译分支，不再落进未知逃生舱', () => {
    expect(translateEvent({ type: 'message.end', channel: 'answer', messageId: 'm-1' })).toEqual({
      kind: 'text-end',
      channel: 'answer',
      segmentId: 'm-1',
    });
    // 标识缺省时仍然是一个完整可用的结束信号——定位靠通道。
    expect(translateEvent({ type: 'message.end', channel: 'reasoning' })).toEqual({
      kind: 'text-end',
      channel: 'reasoning',
      segmentId: undefined,
    });
    expect(translateEvent({ type: 'tool.progress', callId: 'c', text: '12 passed' })).toEqual({
      kind: 'tool-progress',
      callId: 'c',
      text: '12 passed',
    });
  });

  it('通知按级别原样传递', () => {
    expect(translateEvent({ type: 'notice', level: 'warn', message: '慢', code: 'c' })).toEqual({
      kind: 'note',
      level: 'warn',
      text: '慢',
      code: 'c',
    });
  });
});

describe('扩展帧的通用渲染（G2 / U6）', () => {
  const NAMESPACED = pluginEventType('@fixture/owner-a', 'board');
  const unknown = (unknownType: string, payload: Record<string, unknown>): AgentEvent => ({
    type: '$unknown',
    unknownType,
    payload: { type: unknownType, ...payload },
  });

  it('带描述的扩展帧（不限命名空间）打一行「标题 · 摘要 · 状态」', () => {
    for (const type of [NAMESPACED, 'fixture.legacy-card']) {
      expect(
        translateEvent(
          unknown(type, { display: { title: '合成卡片', summary: '三项', state: '进行中' } }),
        ),
      ).toEqual({ kind: 'note', level: 'info', text: '合成卡片 · 三项 · 进行中', code: undefined });
    }
  });

  it('描述的 tone 为 warn 时升为 warn 级；缺席的格子不留分隔符', () => {
    expect(
      translateEvent(unknown(NAMESPACED, { display: { title: '降级', tone: 'warn' } })),
    ).toEqual({ kind: 'note', level: 'warn', text: '降级', code: undefined });
  });

  it('命名空间帧不带描述：有 message 按 level 打一行，否则静默', () => {
    expect(translateEvent(unknown(NAMESPACED, { message: '已同步', level: 'warn' }))).toEqual({
      kind: 'note',
      level: 'warn',
      text: '已同步',
      code: undefined,
    });
    expect(translateEvent(unknown(NAMESPACED, { internal: 1 }))).toBeUndefined();
  });

  it('只喂活动面板的描述符（placement: activity）在终端里静默：它不是对话里的一件事', () => {
    expect(
      translateEvent(
        unknown(NAMESPACED, {
          display: { title: '核对版本号', placement: 'activity', activity: { kindLabel: '合成' } },
        }),
      ),
    ).toBeUndefined();
  });

  it('吸收工具卡的描述符在终端里照样打一行：终端只追加，吸收不适用，工具行另由工具事件打印', () => {
    expect(
      translateEvent(
        unknown(NAMESPACED, {
          display: {
            title: '合成卡片',
            key: 'tool:c1',
            absorbsToolCallId: 'c1',
            summary: '核对版本号 → 运行中',
          },
        }),
      ),
    ).toEqual({
      kind: 'note',
      level: 'info',
      text: '合成卡片 · 核对版本号 → 运行中',
      code: undefined,
    });
  });

  it('实时卡实例（design §23.22）在终端里按通用规则每帧一行：只打描述，不打交给界面的载荷', () => {
    const line = translateEvent(
      unknown(NAMESPACED, {
        display: {
          title: '复核',
          key: 'm1',
          summary: '从代码侧定位问题',
          state: '运行中',
          instance: { surface: 'cards', group: 'g', payload: { secret: '只给界面的快照' } },
        },
      }),
    );

    expect(line).toEqual({
      kind: 'note',
      level: 'info',
      text: '复核 · 从代码侧定位问题 · 运行中',
      code: undefined,
    });
    expect(JSON.stringify(line)).not.toContain('只给界面的快照');
  });

  it('文件块（U14）逐份接在标题后面打「名称 · 大小」，已取代的那份不打', () => {
    expect(
      translateEvent(
        unknown(NAMESPACED, {
          display: {
            title: '合成文件',
            blocks: [
              {
                kind: 'files',
                files: [
                  { id: 'f1', name: 'report.pdf', bytes: 2048 },
                  { id: 'f0', name: 'old.pdf', bytes: 1, status: 'superseded' },
                  { id: 'f2', name: 'notes.md' },
                ],
              },
            ],
          },
        }),
      ),
    ).toEqual({
      kind: 'note',
      level: 'info',
      text: '合成文件 · report.pdf · 2.0 KB · notes.md',
      code: undefined,
    });
  });

  it('文件块里认不出的条目不打，不把内部形状甩给终端', () => {
    expect(
      translateEvent(
        unknown(NAMESPACED, {
          display: {
            title: '合成文件',
            blocks: [
              { kind: 'files', files: [{ name: '无标识' }, 'raw', { id: 'f1', name: ' ' }] },
            ],
          },
        }),
      ),
    ).toEqual({ kind: 'note', level: 'info', text: '合成文件', code: undefined });
  });

  it('说明块（callout）是必须被读到的一句：接在同一行末尾并升为 warn，其余正文块不进终端', () => {
    expect(
      translateEvent(
        unknown(NAMESPACED, {
          display: {
            title: '合成执行者',
            summary: '复现偶发失败',
            state: '失败',
            blocks: [
              { kind: 'text', text: '超出轮数预算\n（30 轮）', format: 'callout' },
              { kind: 'text', text: '正文不进终端', format: 'markdown' },
            ],
          },
        }),
      ),
    ).toEqual({
      kind: 'note',
      level: 'warn',
      text: '合成执行者 · 复现偶发失败 · 失败 · 超出轮数预算 （30 轮）',
      code: undefined,
    });
  });

  it('非命名空间且不带描述的未知事件维持现状', () => {
    expect(translateEvent(unknown('fixture.other', { message: '旧插件' }))).toEqual({
      kind: 'note',
      level: 'info',
      text: '收到本端不认识的事件：fixture.other',
      code: 'fixture.other',
    });
  });
});
