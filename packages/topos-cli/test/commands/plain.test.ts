/**
 * 非交互模式的纯文本输出（tasks 5.1，design D4）。
 *
 * 管道对面那个消费者要的是**可 grep 的行**，不是会被重绘覆盖的画面。因此这里守三条：
 *
 *  1. **「不可用」与「拒绝」必须是两句不同的话。** 这是审批四态在输出层的体现——
 *     合并了，非交互环境的用户就会以为自己（或某条策略）否决了什么，
 *     从而去改一个根本不存在的决定。
 *  2. **一段话不许被拆成几百行。** 文本增量攒到结束信号才成段打印；
 *     异常路径没有结束信号，由终态兜底冲刷，绝不把攒着的内容丢掉。
 *  3. **攒的只有未收尾的那一段。** 内存占用与会话长度无关——与 TUI 的活跃区同一条纪律。
 */
import { describe, expect, it } from 'vitest';

import { createPlainPrinter, plainLine } from '@/commands/plain.js';
import type { PromptOutcome, ToolOutcome, ViewEvent } from '@/render/types.js';

function printed(events: readonly ViewEvent[], ascii = true): readonly string[] {
  const lines: string[] = [];
  const printer = createPlainPrinter((line) => lines.push(line), ascii);
  for (const event of events) {
    printer.handle(event);
  }
  return lines;
}

it('历史产物只陈述事实，不嵌入可能已经不可用的命令', () => {
  const event: ViewEvent = {
    kind: 'artifact-published',
    id: 'a1',
    name: 'report.md',
    category: 'document',
    bytes: 3,
    labels: [],
    excerpt: undefined,
  };

  expect(plainLine(event, true)).not.toContain('topos artifact get');
});

const SUMMARY = {
  inputTokens: 3,
  outputTokens: 4,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  turns: 2,
  wallMs: 7,
};

function finished(): ViewEvent {
  return {
    kind: 'run-finished',
    outcome: 'ok',
    summary: SUMMARY,
    detail: undefined,
    code: undefined,
  };
}

function closed(outcome: PromptOutcome): ViewEvent {
  return { kind: 'prompt-closed', id: 'p1', outcome, detail: undefined };
}

function text(channel: 'answer' | 'reasoning', chunk: string): ViewEvent {
  return { kind: 'text', channel, segmentId: undefined, text: chunk };
}

function textEnd(channel: 'answer' | 'reasoning'): ViewEvent {
  return { kind: 'text-end', channel, segmentId: undefined };
}

function toolFinished(outcome: ToolOutcome, name = 'Read'): ViewEvent {
  return {
    kind: 'tool-finished',
    callId: 'c1',
    name,
    category: 'exec',
    outcome,
    durationMs: 12,
    detail: undefined,
  };
}

describe('结局的措辞不许合并', () => {
  it('「无应答通道」与「已拒绝」是两句不同的话', () => {
    expect(printed([closed('unavailable')])).not.toEqual(printed([closed('rejected')]));
  });

  it('四个结局四句话，一个都不重样', () => {
    const outcomes: readonly PromptOutcome[] = [
      'allowed',
      'rejected',
      'cancelled',
      'unavailable',
      'answered',
    ];
    const lines = outcomes.map((outcome) => printed([closed(outcome)]).join(''));

    expect(new Set(lines).size).toBe(outcomes.length);
  });

  it('工具的四种结局同样不合并成"成功/失败"两态', () => {
    const outcomes: readonly ToolOutcome[] = ['ok', 'error', 'rejected', 'cancelled'];
    const lines = outcomes.map((outcome) => plainLine(toolFinished(outcome), true));

    expect(new Set(lines).size).toBe(outcomes.length);
  });

  it('答复的正文跟在结局后面——回看时要知道当时答的是什么', () => {
    const line = plainLine(
      { kind: 'prompt-closed', id: 'p1', outcome: 'answered', detail: '左' },
      true,
    );

    expect(line).toContain('左');
  });
});

describe('成段打印', () => {
  it('增量攒到结束信号才落成一行，而不是每个增量一行', () => {
    const lines = printed([
      text('answer', '一段'),
      text('answer', '很长的'),
      text('answer', '话'),
      textEnd('answer'),
    ]);

    expect(lines).toEqual(['一段很长的话']);
  });

  it('异常路径没有结束信号，由终态兜底冲刷——攒着的内容不许丢', () => {
    const lines = printed([text('answer', '只说了半句'), finished()]);

    expect(lines[0]).toBe('只说了半句');
  });

  it('冲刷过一次就不会再冲刷第二遍', () => {
    const lines = printed([text('answer', '说完了'), textEnd('answer'), finished()]);

    expect(lines.filter((line) => line === '说完了').length).toBe(1);
  });

  it('思考通道不打印：管道对面要的是答案，而思考常是答案的几倍长', () => {
    const lines = printed([
      text('reasoning', '我在想……'),
      textEnd('reasoning'),
      text('answer', '结论'),
      textEnd('answer'),
    ]);

    expect(lines).toEqual(['结论']);
  });

  it('空的一段不占行——收尾了但什么都没说就是什么都没说', () => {
    expect(printed([text('answer', ''), textEnd('answer')])).toEqual([]);
  });
});

describe('哪些事件值得占一行', () => {
  it('工具开始 / 进度 / 结束各占一行，进度缩进一级表明从属关系', () => {
    const lines = printed([
      { kind: 'tool-started', callId: 'c1', name: 'Read', category: 'read', detail: 'a.txt' },
      { kind: 'tool-progress', callId: 'c1', text: '读了一半\n' },
      toolFinished('ok'),
    ]);

    expect(lines.length).toBe(3);
    expect(lines[1]?.startsWith('  ')).toBe(true);
  });

  it('收尾行认得出工具名——协议不重发它，只能自己按 callId 记住', () => {
    const lines = printed([
      { kind: 'tool-started', callId: 'c1', name: 'Read', category: 'read', detail: 'a.txt' },
      toolFinished('ok'),
    ]);

    expect(lines[1]).toContain('Read');
    expect(lines[1]).not.toContain('c1');
  });

  it('没见过开始事件（续传后接进来）也写得出工具名——名字随收尾事件一起到', () => {
    // 这条曾经断言"只能退回 callId"，是协议缺口的实测形态。
    // `tool.finished` 补上 `name` 之后，缺口没了，断言也就该反过来。
    expect(printed([toolFinished('ok')])[0]).toContain('Read');
  });

  it('老发送端不带名字时才退回 callId——退化是兼容，不是常态', () => {
    const nameless: ViewEvent = {
      kind: 'tool-finished',
      callId: 'c1',
      name: undefined,
      category: 'exec',
      outcome: 'ok',
      durationMs: 12,
      detail: undefined,
    };

    expect(printed([nameless])[0]).toContain('c1');
  });

  it('两个工具并发时各自认领自己的名字，不串行', () => {
    const lines = printed([
      { kind: 'tool-started', callId: 'c1', name: 'Read', category: 'read', detail: undefined },
      { kind: 'tool-started', callId: 'c2', name: 'Bash', category: 'exec', detail: undefined },
      {
        kind: 'tool-finished',
        callId: 'c2',
        name: 'Bash',
        category: 'exec',
        outcome: 'ok',
        durationMs: 1,
        detail: undefined,
      },
      toolFinished('ok'),
    ]);

    expect(lines[2]).toContain('Bash');
    expect(lines[3]).toContain('Read');
  });

  it('运行开始不占行——非交互模式下它不提供任何可用信息', () => {
    expect(plainLine({ kind: 'run-started', runId: 'r1', sessionId: 's1' }, true)).toBeUndefined();
  });

  it('待应答的那一条也占一行：非交互下它随后会被"无应答通道"收掉', () => {
    const lines = printed([
      {
        kind: 'prompt-opened',
        prompt: {
          id: 'p1',
          body: {
            kind: 'approval',
            boundary: {
              kind: 'path-outside',
              subject: '/etc/hosts',
              detail: '/ws',
              access: 'write',
              enforcedBy: 'policy',
            },
            toolName: 'Bash',
            callId: 'c1',
          },
        },
      },
      closed('unavailable'),
    ]);

    expect(lines.length).toBe(2);
    expect(lines[0]).toContain('/etc/hosts');
  });

  it('提问那一条打的是问题本身，不是边界', () => {
    const line = plainLine(
      {
        kind: 'prompt-opened',
        prompt: {
          id: 'p1',
          body: {
            kind: 'input',
            question: '选哪个',
            choices: [],
            allowCustom: false,
            multiple: false,
            multiline: false,
            defaultValue: undefined,
          },
        },
      },
      true,
    );

    expect(line).toContain('选哪个');
  });

  it('提示带上码：没有码就没法在日志里把它归到哪一类', () => {
    const line = plainLine({ kind: 'note', level: 'warn', text: '慢', code: 'SLOW' }, true);

    expect(line).toContain('SLOW');
  });

  it('收尾那一行带着轮数与用量——脚本据它判这次跑得值不值', () => {
    const line = plainLine(finished(), true);

    expect(line).toContain('2');
    expect(line).toContain('7');
  });
});

describe('符号降级', () => {
  it('ASCII 模式与符号模式打出来的不是同一行', () => {
    expect(plainLine(finished(), true)).not.toBe(plainLine(finished(), false));
  });
});

/**
 * 产出的行内呈现（tasks 9.3）。
 *
 * 非交互模式同样要给出取回命令：管道对面的人照样要把东西拿到手，
 * 而"去查文档"是这条链上最容易断掉的一环。
 */
describe('产出行', () => {
  function artifact(id: string, name: string, bytes: number): ViewEvent {
    return {
      kind: 'artifact-published',
      id,
      name,
      category: 'document',
      bytes,
      labels: [],
      excerpt: undefined,
    };
  }

  it('产出行保留名称与大小，但不嵌入可能失效的插件命令', () => {
    const lines = printed([artifact('a3f9c1', 'report.md', 2_517_000)]);

    const text = lines.join('\n');
    expect(text).toContain('report.md');
    expect(text).toContain('2.4 MB');
    expect(text).not.toContain('topos artifact get');
  });

  it('取代事件也留下一行，不会被悄悄丢掉', () => {
    const lines = printed([{ kind: 'artifact-superseded', id: 'old', by: 'new' }]);

    expect(lines.join('\n')).toContain('old');
    expect(lines.join('\n')).toContain('new');
  });
});

/**
 * **多行正文的提示，码另起一行。**
 *
 * `withDetail` 用两个空格把码贴在整条的末尾，这在单行提示上没问题——全仓此前每一条
 * 提示都只有一行。子代理的报告是第一条多行的（`view/translate.ts` 原样透传报告正文），
 * 于是那个码落在结论最后一行的行尾，读起来像结论的一部分。
 *
 * 两条断言分别守住两个方向：多行的挪下去、单行的一字不变。少任何一条，"永远挪下去"
 * 或"永远不挪"都能蒙混过去。
 */
describe('多行正文的提示', () => {
  const CODE = 'subagent.report';

  function note(text: string): ViewEvent {
    return { kind: 'note', level: 'info', text, code: CODE };
  }

  it('正文有换行时，码单独占一行，不粘在正文最后一行的行尾', () => {
    const lines = (plainLine(note('开头一行\n结论那一行'), true) ?? '').split('\n');

    expect(lines.at(-1)?.trim()).toBe(CODE);
    expect(lines.at(-2)).toBe('结论那一行');
  });

  it('单行正文的形态一字不变：码仍旧跟在同一行上', () => {
    const line = plainLine(note('只有一行'), true) ?? '';

    expect(line.includes('\n')).toBe(false);
    expect(line.endsWith(CODE)).toBe(true);
  });
});
