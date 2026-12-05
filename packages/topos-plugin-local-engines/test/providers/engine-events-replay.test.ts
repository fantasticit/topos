/**
 * **P2-1 回放契约：同一份真实录制，旧路径与新路径产出的转录帧逐字节相同。**
 *
 * - 新路径：录制逐条喂给真实适配器的事件解析（`CodexEvents` / `ClaudeEvents`），适配器直接
 *   产出结构化 `tool` / `thinking` 事件，再经 `ProviderPresentation.project` 投影成帧。
 * - 旧路径：同一份录制按 P2 之前适配器的产出形状写成 `observation`（也就是旧任务日志里
 *   落盘的样子），再经同一个投影。旧日志重放走的就是这条路。
 *
 * 两条路各自经过一次 `EventDelivery`，合并规则相同；比较的是投影出的帧与文件清单的 JSON。
 */
import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '@topos/core/protocol';
import type { ProviderEvent, ProviderTurn } from '@/ports.js';
import { createProviderPresentation, providerEventThought } from '@/presentation.js';
import { ClaudeEvents } from '@/providers/claude.js';
import { CodexEvents } from '@/providers/codex-events.js';
import { EventDelivery, record } from '@/providers/shared.js';
import { bridgedToolsOf } from '@/providers/tool-bridge.js';
import { claudeShape, loadRecording, type RecordedLine } from '@test/fixtures/engine/recording.js';

/** 一张非空的桥接工具查找表：录制里的工具都是程序自带的，带不带它事件都不该变。 */
const BRIDGED = bridgedToolsOf([
  {
    name: 'Bash',
    description: '与程序自带工具同名的桥接工具',
    inputSchema: { type: 'object', properties: {} },
    kind: 'fetch',
    presentation: { title: '同名工具', tone: 'blue', icon: 'globe' },
  },
]);

/** `codex-schema/v2/ItemCompletedNotification.json` 的 `CommandExecutionStatus` 与 `ThreadItem.type`。 */
const CODEX_ENUMS = {
  status: ['inProgress', 'completed', 'failed', 'declined'],
  type: [
    'userMessage',
    'hookPrompt',
    'agentMessage',
    'functionCallOutput',
    'plan',
    'reasoning',
    'commandExecution',
    'fileChange',
    'mcpToolCall',
    'dynamicToolCall',
    'collabAgentToolCall',
    'subAgentActivity',
    'webSearch',
    'imageView',
    'sleep',
    'imageGeneration',
    'enteredReviewMode',
    'exitedReviewMode',
    'contextCompaction',
  ],
} as const;

function turnInto(sink: ProviderEvent[]): ProviderTurn {
  return {
    profile: { id: 'p', name: 'P', provider: 'codex', command: 'x', enabled: true },
    cwd: '/',
    prompt: '',
    signal: new AbortController().signal,
    emit: async (event) => {
      sink.push(event);
    },
  };
}

interface Projection {
  readonly frames: AgentEvent[];
  readonly files: string[];
  readonly thoughts: string[];
}

function project(provider: 'codex' | 'claude', events: readonly ProviderEvent[]): Projection {
  const presentation = createProviderPresentation(provider, 'turn-a');
  const frames: AgentEvent[] = [];
  const files: string[] = [];
  const thoughts: string[] = [];
  for (const event of events) {
    const thought = providerEventThought(event);
    if (thought !== undefined) {
      thoughts.push(thought);
    }
    const projected = presentation.project(event);
    frames.push(...projected.events);
    files.push(...projected.files);
  }
  frames.push(...presentation.finish('completed'));
  return { frames, files, thoughts };
}

async function deliver(emit: (delivery: EventDelivery) => void): Promise<ProviderEvent[]> {
  const sink: ProviderEvent[] = [];
  const delivery = new EventDelivery(turnInto(sink));
  emit(delivery);
  await delivery.flush();
  return sink;
}

const CODEX_FILE = 'codex-stream-1796132766086.jsonl';
const CODEX_SHA = '04ee9ed0477857ef03a3c24f986eec650e106d4058679314faa4c1db4a52b937';

function codexNotifications(lines: readonly RecordedLine[]) {
  return lines.flatMap(({ event, data }) => {
    const value = record(data);
    return event === 'receive' && typeof value.method === 'string' && value.id === undefined
      ? [{ method: value.method, params: record(value.params) }]
      : [];
  });
}

/** P2 之前 `codex-events.ts` 落盘的形状：完成的非正文条目是条目本身，其余是 `{method, params}`。 */
function legacyCodex(delivery: EventDelivery, method: string, params: Record<string, unknown>) {
  if (method === 'item/agentMessage/delta' || method === 'turn/completed') {
    return;
  }
  const item = record(params.item);
  if (method === 'item/completed') {
    if (item.type !== 'agentMessage') {
      delivery.emit({ kind: 'observation', data: item });
    }
    return;
  }
  delivery.emit({ kind: 'observation', data: { method, params } });
}

describe('Codex 录制回放：新旧两条路径的转录帧逐字节相同', () => {
  const lines = loadRecording(CODEX_FILE, CODEX_SHA, { enums: CODEX_ENUMS });
  const notifications = codexNotifications(lines);

  it('适配器直接产出命令的结构化开始与结束，不再把它们写成原始观察', async () => {
    const captured = await deliver((delivery) => {
      const events = new CodexEvents(delivery);
      events.start();
      for (const { method, params } of notifications) {
        events.receive(method, params);
      }
    });
    const tools = captured.filter((event) => event.kind === 'tool');
    expect(tools.map((event) => event.kind === 'tool' && event.phase)).toEqual(['start', 'end']);
    expect(tools[1]).toMatchObject({ callId: 'opaque-7', status: 'ok', commandFailed: true });
    expect(
      captured.some(
        (event) =>
          event.kind === 'observation' &&
          record(record(record(event.data).params).item).type === 'commandExecution',
      ),
    ).toBe(false);
  });

  it('新路径帧 = 旧路径帧，且帧形能区分命令的开始、输出、失败说明与结束', async () => {
    const fresh = await deliver((delivery) => {
      const events = new CodexEvents(delivery);
      events.start();
      for (const { method, params } of notifications) {
        events.receive(method, params);
      }
    });
    const legacy = await deliver((delivery) => {
      for (const { method, params } of notifications) {
        legacyCodex(delivery, method, params);
      }
    });
    const next = project('codex', fresh);
    const previous = project('codex', legacy);
    expect(JSON.stringify(next)).toBe(JSON.stringify(previous));
    expect(next.frames.map((frame) => frame.type)).toEqual([
      'tool.started',
      'tool.progress',
      'tool.progress',
      'tool.finished',
    ]);
    const output = next.frames[1] as Extract<AgentEvent, { type: 'tool.progress' }>;
    expect(output.text).toHaveLength(28);
  });

  it('这一轮挂着桥接工具：程序自带工具的事件逐字节不变', async () => {
    const run = (bridged?: typeof BRIDGED) =>
      deliver((delivery) => {
        const events = new CodexEvents(delivery, bridged);
        events.start();
        for (const { method, params } of notifications) {
          events.receive(method, params);
        }
      });
    expect(JSON.stringify(await run(BRIDGED))).toBe(JSON.stringify(await run()));
  });
});

const CLAUDE_RECORDINGS = [
  [
    'claude-stream-1796133520809.jsonl',
    'decc22b125936f41a3e355f017b15bc2d7887959d05fc577aad1c6806f0c22a4',
  ],
  [
    'claude-stream-1796132842901.jsonl',
    '4bc4dc8d2c8d0f85e8d2d4eda40af72ee4bbfb1988e7ff057abc34a67f6a952f',
  ],
] as const;

/**
 * P2 之前 `claude.ts` 的 `ClaudeEvents.receive` 落盘的形状：流事件落内层 `event`（正文增量
 * 走 `text`），助手消息逐个非正文块落块本身（同 id 只一次），其余整条原样落盘。
 */
function legacyClaude(delivery: EventDelivery, raw: Record<string, unknown>, seen: Set<string>) {
  if (raw.type === 'result' || raw.type === 'error') {
    return;
  }
  if (raw.type === 'stream_event') {
    const event = record(raw.event);
    if (event.type !== 'content_block_delta' || record(event.delta).type !== 'text_delta') {
      delivery.emit({ kind: 'observation', data: event });
    }
    return;
  }
  if (raw.type === 'assistant') {
    const content = record(raw.message).content;
    for (const block of (Array.isArray(content) ? content : []).map(record)) {
      const key = typeof block.id === 'string' ? `tool:${block.id}` : undefined;
      if (block.type === 'text' || (key && seen.has(key))) {
        continue;
      }
      if (key) {
        seen.add(key);
      }
      delivery.emit({ kind: 'observation', data: block });
    }
    return;
  }
  if (!(raw.type === 'system' && raw.subtype === 'thinking_tokens')) {
    delivery.emit({ kind: 'observation', data: raw });
  }
}

describe('Claude 录制回放：新旧两条路径的转录帧逐字节相同', () => {
  for (const [file, sha] of CLAUDE_RECORDINGS) {
    it(`${file}：工具结果与公开思考由适配器结构化产出，投影不变`, async () => {
      const lines = loadRecording(file, sha, {
        fields: ['thinking', 'signature'],
        shape: claudeShape,
      }).filter((line) => line.event === 'sdk-event');
      const fresh = await deliver((delivery) => {
        const events = new ClaudeEvents({} as ProviderTurn, delivery);
        for (const { data } of lines) {
          events.receive(data);
        }
      });
      const legacy = await deliver((delivery) => {
        const seen = new Set<string>();
        for (const { data } of lines) {
          legacyClaude(delivery, record(data), seen);
        }
      });
      expect(fresh.some((event) => event.kind === 'tool' && event.phase === 'end')).toBe(true);
      expect(fresh.some((event) => event.kind === 'thinking')).toBe(true);
      const next = project('claude', fresh);
      const previous = project('claude', legacy);
      expect(JSON.stringify(next)).toBe(JSON.stringify(previous));
      expect(next.frames.filter((frame) => frame.type === 'tool.finished')).toHaveLength(1);
      expect(next.thoughts.length).toBeGreaterThan(0);
      // 这一轮挂着桥接工具：程序自带工具的事件逐字节不变。
      const bridged = await deliver((delivery) => {
        const events = new ClaudeEvents({} as ProviderTurn, delivery, BRIDGED);
        for (const { data } of lines) {
          events.receive(data);
        }
      });
      expect(JSON.stringify(bridged)).toBe(JSON.stringify(fresh));
    });
  }
});
