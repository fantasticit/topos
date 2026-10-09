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

  it('上下文压力直译成瞬时区警告，阈值两档都在', () => {
    expect(
      translateEvent({
        type: 'context.pressure',
        estimatedTokens: 90_000,
        limitTokens: 100_000,
        thresholdRatio: 0.8,
        thresholdTokens: 80_000,
      }),
    ).toEqual({
      kind: 'note',
      level: 'warn',
      text: '上下文用量约 90000 token，已达上限 100000 的 80%（阈值 80000）。',
      code: 'context.pressure',
    });
  });
});

/**
 * 协议次版本 6 增补的两个产物事件。
 *
 * 它们此前落在未知逃生舱里被降级成一行通用提示——运行时不崩、不丢帧，
 * 但界面上一件产出都看不见。补分支的方式是**加分支**，不是把类型放宽：
 * 逃生舱那一支仍然只接 `$unknown`，于是下一次协议增补照样会在编译期把每一处点名。
 */
describe('产物事件', () => {
  it('发布事件直译成一条产出，元数据与取回所需的标识都带过去', () => {
    expect(
      translateEvent({
        type: 'artifact.published',
        artifact: {
          id: 'a3f9c1',
          name: 'report.md',
          kind: 'document',
          mediaType: 'text/markdown',
          bytes: 2_517_000,
          digest: 'sha256-x',
          createdAt: 1,
          labels: ['交付'],
          origin: { runId: 'run-1' },
          locator: 'blob-1',
          preview: { excerpt: '第一行' },
        },
      }),
    ).toEqual({
      kind: 'artifact-published',
      id: 'a3f9c1',
      name: 'report.md',
      category: 'document',
      bytes: 2_517_000,
      labels: ['交付'],
      excerpt: '第一行',
    });
  });

  it('没有预览时照样直译，只是不带摘录——降级形态是可用状态', () => {
    const view = translateEvent({
      type: 'artifact.published',
      artifact: {
        id: 'a1',
        name: 'a.bin',
        kind: '将来才有的新分类',
        mediaType: 'application/octet-stream',
        bytes: 3,
        digest: 'd',
        createdAt: 1,
        labels: [],
        origin: { runId: 'r1' },
        locator: 'l',
      },
    });

    // `kind` 在协议上刻意是不透明字符串：对端多出一档新分类不该让这一帧被拒。
    expect(view).toEqual({
      kind: 'artifact-published',
      id: 'a1',
      name: 'a.bin',
      category: '将来才有的新分类',
      bytes: 3,
      labels: [],
      excerpt: undefined,
    });
  });

  it('取代事件直译成一条取代，两个标识都在', () => {
    expect(translateEvent({ type: 'artifact.superseded', id: 'old', by: 'new' })).toEqual({
      kind: 'artifact-superseded',
      id: 'old',
      by: 'new',
    });
  });

  it('逃生舱仍然只接未知类型：产物事件不再走那条路', () => {
    const unknown = translateEvent({
      type: '$unknown',
      unknownType: 'artifact.somethingElse',
      payload: {},
    });

    expect(unknown).toEqual({
      kind: 'note',
      level: 'info',
      text: '收到本端不认识的事件：artifact.somethingElse',
      code: 'artifact.somethingElse',
    });
  });
});

describe('上下文临近上限（协议次版本 7）', () => {
  it('给数不给形容词：估算值、上限与阈值一并呈现', () => {
    const view = translateEvent({
      type: 'context.pressure',
      estimatedTokens: 8_200,
      limitTokens: 10_000,
      thresholdRatio: 0.8,
      thresholdTokens: 8_000,
    });

    // 只说"快满了"，用户没法判断该收尾、该压缩还是该忽略。
    expect(view?.kind).toBe('note');
    expect(view?.kind === 'note' ? view.text : '').toContain('8200');
    expect(view?.kind === 'note' ? view.text : '').toContain('10000');
    // 要人做决定的事不能混进普通信息流里被划过去。
    expect(view?.kind === 'note' ? view.level : '').toBe('warn');
  });

  it('压缩发生时宿主看得到——静默折叠用户的历史是不可接受的', () => {
    const view = translateEvent({
      type: 'notice',
      level: 'info',
      code: 'topos.context.compacted',
      message: '已压缩历史：遮蔽到第 12 条，估算用量 9000 → 1200 token。',
    });

    expect(view?.kind === 'note' ? view.text : '').toContain('已压缩历史');
    expect(view?.kind === 'note' ? view.code : '').toBe('topos.context.compacted');
  });
});

/**
 * **子代理交回的报告（协议次版本 9）。**
 *
 * 这一支是补的，而它补的是一次真回归：`core/session/replay.ts` 从前把日志里那条
 * `subagent.report` 会话事件扔进 `default` 分支，降级成一条通用 notice，`topos replay`
 * 至少还打得出一行；投影规则落地之后它成了一条真的协议事件，而这里一个分支都没有
 * ——`translateEvent` 返回 `undefined`，调用方跳过，**一个字都不打**。
 *
 * `replay.ts` 文件头自己写着两个宿主对同一段历史必须给出同一份呈现。桌面端看得见那
 * 张卡、命令行整段消失，正是它说的那种分歧，而分歧是无声的。
 */
describe('子代理交回的报告', () => {
  const SUBAGENT_ID = 'e3c80b25-52c0-49c6-a55b-45bd7c0750b9';
  const CONCLUSION = '三家里最便宜的是甲。';

  const OTHER_SUBAGENT_ID = '7a1f9d64-0b2e-4c88-9f31-5ad0c6e21b47';

  function reportOf(
    id: string,
    status: 'completed' | 'failed' | 'interrupted',
    summary: string,
  ): AgentEvent {
    return { type: 'subagent.report', id, status, summary };
  }

  function report(status: 'completed' | 'failed' | 'interrupted', summary: string): AgentEvent {
    return reportOf(SUBAGENT_ID, status, summary);
  }

  function textOf(event: AgentEvent): string {
    const view = translateEvent(event);
    return view?.kind === 'note' ? view.text : '';
  }

  /**
   * **正向锚点与否定断言必须并在同一个 `it` 里。**
   *
   * 拆成两条时，"翻译层自己不往输出里加子代理标识"那一条**杀不死"删掉整个
   * `case 'subagent.report'`"这个变异**：翻译返回 `undefined`，`textOf` 退化成空串，
   * 而空串自然不含标识——一条断言在空集上恒真。并进来之后，`view?.kind` 与
   * `toContain(CONCLUSION)` 先把"这一支还在、且打的是结论本身"钉死，否定断言才落在
   * 一段真有内容的正文上。
   *
   * 第三条断言钉的是更强的那条性质：**输出不得是标识的函数**。`not.toContain` 只挡得住
   * 把完整标识拼进去，挡不住拼一截前缀；同一份结论换个标识后逐字相同，才把这条堵死。
   *
   * 断言用的是**裸结论**那种正文（实时那条链上 `summary` 就是它）：历史那条链上正文里
   * 带着的那个标识是**日志里真有的字**，`topos replay` 要的正是逐字重现，这条用例问的
   * 是"翻译层自己有没有往里加一个"。
   */
  it('打出来的是结论本身，且翻译层自己不往里加子代理标识', () => {
    const view = translateEvent(report('completed', CONCLUSION));
    const text = textOf(report('completed', CONCLUSION));

    expect(view?.kind).toBe('note');
    expect(text).toContain(CONCLUSION);
    expect(text).not.toContain(SUBAGENT_ID);
    expect(textOf(reportOf(OTHER_SUBAGENT_ID, 'completed', CONCLUSION))).toBe(text);
  });

  /**
   * **有正文时一个字都不往前面加。** 从前这里无条件拼一句「子代理已完成，报告如下：」，
   * 而回放那条路的正文自己就以一模一样的一句开头（`renderSubagentReport` 的产物），
   * 于是 `topos replay` 把同一件事说两遍、第二遍还带着一个 36 位的标识。
   *
   * 断言落在**逐字相同**上，不落在"不含某句文案"上：后者是在断言表现层的措辞，而这里
   * 要守的性质是"这一路做的是逐字重现，不是拼接"。
   */
  it('有正文时原样透传，不在前面拼一句状态说明', () => {
    expect(textOf(report('completed', CONCLUSION))).toBe(CONCLUSION);
    expect(textOf(report('failed', CONCLUSION))).toBe(CONCLUSION);
  });

  /**
   * **没跑完与跑完了在终端上分得开。** 合成一个级别，一次失败的子代理会混在普通信息
   * 流里被划过去——而那正是用户唯一需要停下来看一眼的那一条。
   */
  it('没跑完的那两种落在告警一档，跑完了的落在信息一档', () => {
    const levelOf = (event: AgentEvent): string => {
      const view = translateEvent(event);
      return view?.kind === 'note' ? view.level : '';
    };

    expect(levelOf(report('completed', CONCLUSION))).toBe('info');
    expect([levelOf(report('failed', '')), levelOf(report('interrupted', ''))]).toEqual([
      'warn',
      'warn',
    ]);
  });

  /**
   * **空结论也得说得出一句话。** `failed` / `interrupted` 的报告按定义可能什么都没来得及
   * 总结（插件那侧真跑一次录下来的就是 `{ status: 'failed', summary: '' }`）。照着拼会
   * 打出一个以冒号收尾、后面什么都没有的行。
   */
  it('结论是空的时候，打出来的不是一个悬着的空行', () => {
    const text = textOf(report('failed', ''));

    expect(text).not.toBe('');
    expect(text.endsWith('\n')).toBe(false);
  });
});

/**
 * **子代理怎么收的尾（`subagent.status`）。**
 *
 * 报告那一支改成逐字重现报告正文之后，实时那条路上**有正文**的 `failed` 与
 * `interrupted` 只剩同一个 `warn` 徽标——「没跑完」看得出来，「是出错还是被中断」
 * 看不出来。而这个字日志一侧不缺：这条事件自己带着 `status` 与 `reason`，
 * 此前只是命令行刻意没给它分支。
 *
 * `reason` 更是只有这一条路带得出来：报告事件上根本没有这一格。
 */
describe('子代理怎么收的尾', () => {
  const STATUS_SUBAGENT_ID = '0f2b1c77-9a4e-4d10-bd63-2c8e5f01a934';
  const REASON = '目标目录在本次运行的可写边界之外';

  function status(
    state: 'running' | 'completed' | 'failed' | 'interrupted',
    reason?: string,
  ): AgentEvent {
    return {
      type: 'subagent.status',
      id: STATUS_SUBAGENT_ID,
      status: state,
      ...(reason === undefined ? {} : { reason }),
    };
  }

  function statusTextOf(event: AgentEvent): string {
    const view = translateEvent(event);
    return view?.kind === 'note' ? view.text : '';
  }

  /**
   * **这就是这一支存在的全部理由。** 两种非正常收尾必须在屏幕上分得开——用户对
   * 「它自己出错了」与「我按了停止」要做的下一步不是同一件事。
   *
   * 正向锚点（`kind` 是 `note`、级别是 `warn`）与"两者不同"并进同一个 `it`：
   * 拆开的话，"两者不同"在**整支被删掉**的变异下会对着两个空串成立。
   */
  it('执行出错与已中断在屏幕上是两句不同的话', () => {
    const failed = translateEvent(status('failed'));
    const interrupted = translateEvent(status('interrupted'));

    expect(failed?.kind).toBe('note');
    expect(failed?.kind === 'note' ? failed.level : '').toBe('warn');
    expect(interrupted?.kind).toBe('note');
    expect(statusTextOf(status('failed'))).not.toBe('');
    expect(statusTextOf(status('failed'))).not.toBe(statusTextOf(status('interrupted')));
  });

  /**
   * **原因要原样带出来。** 协议上它是给人读的一句话（崩溃的异常、中断者给的话、
   * 预算耗尽），而报告事件上没有这一格——不打，用户就只知道"没跑完"。
   */
  it('给了原因就原样带上，没给也不打成一个悬着的冒号', () => {
    const withReason = statusTextOf(status('failed', REASON));
    const without = statusTextOf(status('failed'));

    expect(withReason).toContain(REASON);
    expect(withReason).not.toBe(without);
    expect(without.endsWith('：')).toBe(false);
  });

  /**
   * **这一行自己不打子代理标识**（与报告那一支、`process-names.ts` 同一条裁决）：
   * 它按协议是不透明串，对用户不构成信息。
   *
   * 第二条断言钉的是更强的那条性质：**输出不得是标识的函数**。`not.toContain` 只挡得住
   * 把完整标识拼进去，挡不住拼一截前缀。
   */
  it('翻译层自己不往这一行里加子代理标识', () => {
    const text = statusTextOf(status('failed', REASON));
    const other: AgentEvent = {
      type: 'subagent.status',
      id: 'd41d8cd9-8f00-3204-a980-0998ecf8427e',
      status: 'failed',
      reason: REASON,
    };

    expect(text).not.toBe('');
    expect(text).not.toContain(STATUS_SUBAGENT_ID);
    expect(statusTextOf(other)).toBe(text);
  });

  /**
   * **正常那两档一个字都不打。**
   *
   * `running`：这次派出工具行已经打过了（带着专家名与任务说明），再来一行"开始了"
   * 是同一件事说两遍；`completed`：紧跟着的报告行就是它的结论。
   *
   * 这条不是"少打两行"的排版偏好——它守的是本节刚刚撤掉过的那个毛病：凭空多说一句。
   */
  it('在飞与正常收尾都不占一行', () => {
    expect(translateEvent(status('running'))).toBe(undefined);
    expect(translateEvent(status('completed'))).toBe(undefined);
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

  it('非命名空间且不带描述的未知事件维持现状', () => {
    expect(translateEvent(unknown('fixture.other', { message: '旧插件' }))).toEqual({
      kind: 'note',
      level: 'info',
      text: '收到本端不认识的事件：fixture.other',
      code: 'fixture.other',
    });
  });
});
