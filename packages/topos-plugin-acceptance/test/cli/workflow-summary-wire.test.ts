/**
 * Workflow 工具摘要在 CLI 组合根下的 Wire（C7 / G2 U4）。
 *
 * 入参刻意带一个通用短字段表里排在 `name` 前面的 `pattern`：CLI 通用摘要会挑它，
 * 只有按 owner 规格计算才会摆出流程名。`topos replay` 不装任何插件，等价于 owner 停用后
 * 读历史——摘要只能来自日志里封存的规格 + 已记录入参。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { runCli } from '@cli/cli.js';
import { createInProcessConnector } from '@cli/commands/connect.js';

import { makeHome } from '@cli-test/fixtures/agent-home.js';
import type { TempHome } from '@cli-test/fixtures/agent-home.js';
import { createOfficialPluginRuntimeFixture } from '../fixtures/cli-official-plugin-runtime.js';

const homes: TempHome[] = [];
const SESSION = 's-workflow-summary';
const FLOW = 'release-review';
const DECOY = 'decoy-pattern';

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => home.cleanup()));
});

function loadTransport(): ModelTransport {
  let turn = 0;
  return {
    id: 'workflow-summary',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const current = turn;
      turn += 1;
      yield { type: 'message_start', messageId: `m${String(current)}` };
      if (current === 0) {
        yield { type: 'tool_call_start', callId: 'load', name: 'workflow_load' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'load',
          partialJson: JSON.stringify({ name: FLOW, pattern: DECOY }),
        };
        yield { type: 'tool_call_end', callId: 'load' };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '完成' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield {
        type: 'usage',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
}

function capture(): {
  readonly io: { out(line: string): void; err(line: string): void };
  text(): string;
} {
  const lines: string[] = [];
  return {
    io: { out: (line) => lines.push(line), err: (line) => lines.push(line) },
    text: () => lines.join('\n'),
  };
}

describe('Workflow 工具摘要的 CLI Wire', () => {
  it('实时输出与插件缺席的回放都按 owner 规格摆出流程名', async () => {
    const plugins = await createOfficialPluginRuntimeFixture(['work', 'workflow']);
    const home = makeHome();
    homes.push(home);
    const env = home.env();
    const live = capture();
    try {
      const code = await runCli(['run', '装载发布流程', '--session', SESSION], live.io, {
        env,
        connect: createInProcessConnector({
          modelTransport: loadTransport(),
          pluginContributions: plugins.registry,
        }),
      });
      expect(code).toBe(0);
    } finally {
      await plugins.revoke();
    }
    // 开始行（`▶ <标题>  <摘要>`）。流式入参那一档先有一行字节数，真正的摘要在入参到达那一行。
    const startLines = (text: string) =>
      text.split('\n').filter((line) => line.startsWith('▶') && line.includes('装载流程'));
    expect(startLines(live.text()).some((line) => line.endsWith(FLOW))).toBe(true);
    expect(live.text()).not.toContain(DECOY);

    const replay = capture();
    expect(await runCli(['replay', SESSION], replay.io, { env })).toBe(0);
    expect(startLines(replay.text()).some((line) => line.endsWith(FLOW))).toBe(true);
    expect(replay.text()).not.toContain(DECOY);
  });
});
