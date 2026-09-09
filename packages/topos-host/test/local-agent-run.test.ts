/**
 * 本机 Agent 那条路上的**两件事**：跑的过程看不看得见，跑砸了说不说得清。
 *
 * 两件都是实测逼出来的：
 *
 *  1. 一位跑 `claude -p` 的成员可以跑三十分钟，而这段时间里用户屏幕上只有一条绕着
 *     卡片跑的光带——`ProcessRunner` 那条路此前是 `await run()` 一把梭，输出要等进程
 *     结束才解析，`onOutput` 这个端口从来没被用过。
 *  2. 未登录 / 配额耗尽时，`claude -p` 照样 0 退出码但不给最终回复，而这里此前把它
 *     翻成一句「Claude Code 已退出，但没有返回最终回复」——一句彻底误导人的话：
 *     读到它的人会以为是模型不肯说话，而真正该做的是去登录。
 *
 * 形状不是猜的，是在本机真跑一次录下来的（`--output-format stream-json --verbose`）。
 */
import { describe, expect, it } from 'vitest';

import {
  claudeStreamReader,
  codexStreamReader,
  localFailureMessage,
  type LocalStreamReader,
} from '@/local-agent-run.js';

function feed(reader: LocalStreamReader, chunks: readonly string[]): readonly string[] {
  const notes: string[] = [];
  for (const chunk of chunks) {
    reader.push(chunk, (note) => notes.push(note));
  }
  return notes;
}

/** 收场那一行，**不带换行**——两家各一份，字面量只写这一处。 */
const CLAUDE_RESULT_LINE = JSON.stringify({
  type: 'result',
  subtype: 'success',
  result: '一切就绪',
  is_error: false,
});
const CODEX_RESULT_LINE = JSON.stringify({
  type: 'item.completed',
  item: { type: 'agent_message', text: '评审完成' },
});

/**
 * **最后一行不带换行**——进程收场时这是常态，不是异常。
 *
 * 攒半行的读者只在读到换行才出队，因此没有一次收尾冲刷的话，`result` 那一行永远
 * 进不了解析器：一次**成功**的运行会被判成「没有交回结论」。
 */
describe('收场时把攒着的半行交出去', () => {
  it.each([
    ['Claude Code', claudeStreamReader, CLAUDE_RESULT_LINE, '一切就绪'],
    ['Codex', codexStreamReader, CODEX_RESULT_LINE, '评审完成'],
  ])('%s 的最后一行没有换行也取得到结论', (_label, make, line, expected) => {
    const reader = make();

    feed(reader, [line]);
    expect(reader.result()).toBeUndefined();
    reader.end();

    expect(reader.result()).toBe(expected);
  });

  it('收场之后再调一次不会重复解析', () => {
    const reader = claudeStreamReader();

    feed(reader, [CLAUDE_RESULT_LINE]);
    reader.end();
    reader.end();

    expect(reader.result()).toBe('一切就绪');
  });
});

const CLAUDE_LINES = [
  JSON.stringify({ type: 'system', subtype: 'init', session_id: 's' }),
  JSON.stringify({
    type: 'assistant',
    message: {
      content: [
        {
          type: 'tool_use',
          name: 'Bash',
          input: { command: 'ls -la', description: '列出当前目录' },
        },
      ],
    },
  }),
  JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: '读完了' }] } }),
  JSON.stringify({ type: 'result', subtype: 'success', result: '收到', is_error: false }),
];

describe('Claude Code 的流式输出', () => {
  it('工具调用与说的话都变成一句进度，最终回复单独取', () => {
    const reader = claudeStreamReader();
    const notes = feed(reader, [`${CLAUDE_LINES.join('\n')}\n`]);

    expect(notes).toEqual(['列出当前目录', '读完了']);
    expect(reader.result()).toBe('收到');
  });

  it('分片到达也认得出来——一行被切成两半是常态', () => {
    const whole = `${CLAUDE_LINES.join('\n')}\n`;
    const reader = claudeStreamReader();
    const half = Math.floor(whole.length / 2);
    const notes = feed(reader, [whole.slice(0, half), whole.slice(half)]);

    expect(notes).toEqual(['列出当前目录', '读完了']);
    expect(reader.result()).toBe('收到');
  });

  it('没有 description 的工具调用退回工具名，不把命令原文摆出去', () => {
    const reader = claudeStreamReader();
    const notes = feed(reader, [
      `${JSON.stringify({
        type: 'assistant',
        message: {
          content: [
            { type: 'tool_use', name: 'Bash', input: { command: 'curl -H "authorization: 秘密"' } },
          ],
        },
      })}\n`,
    ]);

    expect(notes).toEqual(['正在执行 Bash']);
    expect(notes.join('')).not.toContain('秘密');
  });

  it('过长的一句话按上限截断——进度是一行提示，不是日志', () => {
    const reader = claudeStreamReader();
    const notes = feed(reader, [
      `${JSON.stringify({
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'x'.repeat(500) }] },
      })}\n`,
    ]);

    expect((notes[0] ?? '').length).toBeLessThan(200);
  });

  it('报错的结果行不当成结论', () => {
    const reader = claudeStreamReader();
    feed(reader, [
      `${JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true })}\n`,
    ]);

    expect(reader.result()).toBeUndefined();
  });
});

describe('Codex 的流式输出', () => {
  it('中间条目变成进度，最终回复单独取', () => {
    const reader = codexStreamReader();
    const notes = feed(reader, [
      `${[
        JSON.stringify({ type: 'thread.started', thread_id: 't1' }),
        JSON.stringify({
          type: 'item.completed',
          item: { type: 'command_execution', command: 'pnpm test' },
        }),
        JSON.stringify({
          type: 'item.completed',
          item: { type: 'agent_message', text: '评审完成' },
        }),
      ].join('\n')}\n`,
    ]);

    expect(notes).toEqual(['正在执行命令']);
    expect(reader.result()).toBe('评审完成');
  });
});

describe('跑砸了那句话', () => {
  it('进程没起来时说的是命令起不来，不是"没有返回回复"', () => {
    const message = localFailureMessage('Claude Code', {
      exitCode: null,
      stdout: '',
      stderr: '',
      timedOut: false,
      outputTruncated: false,
      spawnError: 'spawn /usr/local/bin/claude ENOENT',
    });

    expect(message).toContain('ENOENT');
    expect(message).toContain('Claude Code');
  });

  it('超时说的是超时，且给得出下一步', () => {
    const message = localFailureMessage('Codex', {
      exitCode: null,
      stdout: '',
      stderr: '',
      timedOut: true,
      outputTruncated: false,
    });

    expect(message).toContain('超时');
  });

  /*
   * **未登录是最常踩的一种**，而它此前完全说不出口：退出码 0、没有最终回复，
   * 于是用户读到的是「已退出，但没有返回最终回复」。原文里那句话必须带出来。
   */
  it('跑完了却没有结论时，把进程自己说的话原样带出来', () => {
    const message = localFailureMessage('Claude Code', {
      exitCode: 0,
      stdout: 'Invalid API key · Please run /login',
      stderr: '',
      timedOut: false,
      outputTruncated: false,
    });

    expect(message).toContain('/login');
  });

  it('什么都没说时如实说没有输出，不编一个原因', () => {
    const message = localFailureMessage('Codex', {
      exitCode: 3,
      stdout: '',
      stderr: '',
      timedOut: false,
      outputTruncated: false,
    });

    expect(message).toContain('3');
  });
});
