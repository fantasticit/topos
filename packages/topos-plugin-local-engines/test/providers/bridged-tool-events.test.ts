/**
 * 桥接工具的上屏（两款程序共用的那一半）：程序报回来的条目若属于本插件挂的工具服务，工具行的
 * 名字取工具自己的名字，类别与展示信息取平台端口给的那一份，并随开始事件一起落盘；别的服务与
 * 程序自带的工具照旧。
 */
import { describe, expect, it } from 'vitest';

import {
  toolPresentationReceiptEvent,
  type AgentEvent,
  type ToolUiPresentation,
} from '@topos/core/protocol';

import type { ProviderEvent, ProviderToolDescriptor, ProviderTurn } from '@/ports.js';
import { createProviderPresentation } from '@/presentation.js';
import { ClaudeEvents } from '@/providers/claude-events.js';
import { CodexEvents } from '@/providers/codex-events.js';
import { EventDelivery } from '@/providers/shared.js';
import { bridgedToolsOf, claudeBridgedName, TOOL_BRIDGE_SERVER } from '@/providers/tool-bridge.js';
import { toolRowId } from '@/tool-activity.js';

const PRESENTATION: ToolUiPresentation = { title: '打开页面', tone: 'blue', icon: 'globe' };
const PAGE: ProviderToolDescriptor = {
  name: 'page_open',
  description: '打开一个页面',
  inputSchema: { type: 'object', properties: {} },
  kind: 'fetch',
  presentation: PRESENTATION,
};
/** 没有声明类别与展示信息的工具。 */
const PLAIN: ProviderToolDescriptor = {
  name: 'note_add',
  description: '记一条笔记',
  inputSchema: { type: 'object', properties: {} },
};
const BRIDGED = bridgedToolsOf([PAGE, PLAIN]);

async function deliver(emit: (delivery: EventDelivery) => void): Promise<ProviderEvent[]> {
  const sink: ProviderEvent[] = [];
  const delivery = new EventDelivery({
    emit: async (event: ProviderEvent) => void sink.push(event),
  } as unknown as ProviderTurn);
  emit(delivery);
  await delivery.flush();
  return sink;
}

function codexItem(server: string, tool: string, status: 'inProgress' | 'completed') {
  return {
    id: 'item-1',
    type: 'mcpToolCall',
    server,
    tool,
    arguments: { url: 'http://127.0.0.1:8080/' },
    status,
    ...(status === 'completed' ? { result: { content: [{ type: 'text', text: '已打开' }] } } : {}),
  };
}

async function codexStarts(server: string, tool: string, bridged = BRIDGED) {
  const events = await deliver((delivery) => {
    const codex = new CodexEvents(delivery, bridged);
    codex.start();
    codex.receive('item/started', { item: codexItem(server, tool, 'inProgress') });
    codex.receive('item/completed', { item: codexItem(server, tool, 'completed') });
  });
  return events.filter((event) => event.kind === 'tool' && event.phase === 'start');
}

async function claudeStarts(name: string, bridged = BRIDGED) {
  const events = await deliver((delivery) => {
    new ClaudeEvents({}, delivery, bridged).receive({
      type: 'assistant',
      message: { id: 'm1', content: [{ type: 'tool_use', id: 'toolu-1', name, input: {} }] },
    });
  });
  return events.filter((event) => event.kind === 'tool' && event.phase === 'start');
}

describe('Codex：按服务名认桥接工具', () => {
  it('本服务的工具：名字是工具名，类别与展示信息取端口给的那一份', async () => {
    expect(await codexStarts(TOOL_BRIDGE_SERVER, 'page_open')).toEqual([
      expect.objectContaining({
        callId: 'item-1',
        name: 'page_open',
        toolKind: 'fetch',
        presentation: PRESENTATION,
      }),
    ]);
  });

  it('工具没有声明类别与展示信息：按其他类别，不带展示信息', async () => {
    const [start] = await codexStarts(TOOL_BRIDGE_SERVER, 'note_add');
    expect(start).toMatchObject({ name: 'note_add', toolKind: 'other' });
    expect(start).not.toHaveProperty('presentation');
  });

  it('别的服务上同名的工具：照旧，不取端口那一份', async () => {
    const [start] = await codexStarts('other_server', 'page_open');
    expect(start).toMatchObject({ name: 'page_open', toolKind: 'other' });
    expect(start).not.toHaveProperty('presentation');
  });

  it('这一轮没有查找表：本服务的工具也只是一条普通条目', async () => {
    const [start] = await codexStarts(TOOL_BRIDGE_SERVER, 'page_open', bridgedToolsOf([]));
    expect(start).toMatchObject({ name: 'page_open', toolKind: 'other' });
    expect(start).not.toHaveProperty('presentation');
  });
});

describe('Claude Code：按名字前缀认桥接工具', () => {
  it('本服务的工具：名字去掉前缀，类别与展示信息取端口给的那一份', async () => {
    expect(await claudeStarts(claudeBridgedName('page_open'))).toEqual([
      expect.objectContaining({
        callId: 'toolu-1',
        name: 'page_open',
        toolKind: 'fetch',
        presentation: PRESENTATION,
      }),
    ]);
  });

  it('别的服务的工具：名字原样，不取端口那一份', async () => {
    const [start] = await claudeStarts('mcp__other_server__page_open');
    expect(start).toMatchObject({ name: 'mcp__other_server__page_open', toolKind: 'other' });
    expect(start).not.toHaveProperty('presentation');
  });

  it('程序自带的工具照旧', async () => {
    const [start] = await claudeStarts('Bash');
    expect(start).toMatchObject({ name: 'Bash', toolKind: 'exec' });
    expect(start).not.toHaveProperty('presentation');
  });
});

function frames(provider: 'codex' | 'claude', events: readonly ProviderEvent[]): AgentEvent[] {
  const presentation = createProviderPresentation(provider, 'turn-a');
  return [
    ...events.flatMap((event) => presentation.project(event).events),
    ...presentation.finish('completed'),
  ];
}

const ROW = toolRowId('turn-a', 'toolu-1');
const RECEIPT = toolPresentationReceiptEvent({ callId: ROW, uiPresentation: PRESENTATION });

describe('呈现：开始事件自带的展示信息', () => {
  it('落成一条工具行，回执用事件带来的那一份', async () => {
    const starts = await claudeStarts(claudeBridgedName('page_open'));
    const projected = frames('claude', starts);
    expect(projected.filter((frame) => frame.type === 'tool.started')).toEqual([
      expect.objectContaining({ callId: ROW, name: 'page_open', kind: 'fetch' }),
    ]);
    expect(projected).toContainEqual(RECEIPT);
  });

  it('重放不依赖当时的工具表：落盘的开始事件单独投影，结果相同', async () => {
    const starts = await claudeStarts(claudeBridgedName('page_open'));
    const replayed = JSON.parse(JSON.stringify(starts)) as ProviderEvent[];
    expect(JSON.stringify(frames('claude', replayed))).toBe(
      JSON.stringify(frames('claude', starts)),
    );
  });

  it('流式成形的桥接工具：进度帧就用工具名，全程只有一次开始，回执只有工具自己的那一份', async () => {
    const name = claudeBridgedName('page_open');
    const events = await deliver((delivery) => {
      const claude = new ClaudeEvents({}, delivery, BRIDGED);
      const stream = (event: Record<string, unknown>) =>
        claude.receive({ type: 'stream_event', event });
      stream({
        type: 'content_block_start',
        index: 1,
        content_block: { type: 'tool_use', id: 'toolu-1', name },
      });
      stream({
        type: 'content_block_delta',
        index: 1,
        delta: { type: 'input_json_delta', partial_json: '{"url":"http://127.0.0.1:8080/"}' },
      });
      stream({ type: 'content_block_stop', index: 1 });
      claude.receive({
        type: 'assistant',
        message: {
          id: 'm1',
          content: [
            { type: 'tool_use', id: 'toolu-1', name, input: { url: 'http://127.0.0.1:8080/' } },
          ],
        },
      });
    });
    const projected = frames('claude', events);
    const named = projected.filter(
      (frame): frame is Extract<AgentEvent, { name: string }> => 'name' in frame,
    );
    expect(named.length).toBeGreaterThan(1);
    expect(new Set(named.map((frame) => frame.name))).toEqual(new Set(['page_open']));
    expect(projected.filter((frame) => frame.type === 'tool.started')).toEqual([
      expect.objectContaining({ callId: ROW, name: 'page_open', kind: 'fetch' }),
    ]);
    const receipts = projected.filter((frame) => frame.type === RECEIPT.type);
    expect(receipts).toEqual([RECEIPT]);
  });

  it('流式成形的其他工具照旧在入参收齐时开始', async () => {
    const events = await deliver((delivery) => {
      const claude = new ClaudeEvents({}, delivery, BRIDGED);
      const stream = (event: Record<string, unknown>) =>
        claude.receive({ type: 'stream_event', event });
      stream({
        type: 'content_block_start',
        index: 1,
        content_block: { type: 'tool_use', id: 'toolu-1', name: 'Bash' },
      });
      stream({
        type: 'content_block_delta',
        index: 1,
        delta: { type: 'input_json_delta', partial_json: '{"command":"pwd"}' },
      });
      stream({ type: 'content_block_stop', index: 1 });
    });
    expect(frames('claude', events).filter((frame) => frame.type === 'tool.started')).toEqual([
      expect.objectContaining({ callId: ROW, name: 'Bash', kind: 'exec' }),
    ]);
  });
});

describe('Claude：桥接工具的失败结果', () => {
  /** 一次桥接调用收到失败结果；`stopBefore` 决定结果到达前这一轮是否已被停止。 */
  async function failedEnd(stopBefore: boolean) {
    const controller = new AbortController();
    const events = await deliver((delivery) => {
      const claude = new ClaudeEvents({ signal: controller.signal }, delivery, BRIDGED);
      claude.receive({
        type: 'assistant',
        message: {
          id: 'm1',
          content: [
            { type: 'tool_use', id: 'toolu-1', name: claudeBridgedName('page_open'), input: {} },
          ],
        },
      });
      if (stopBefore) {
        controller.abort();
      }
      claude.receive({
        type: 'user',
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 'toolu-1', is_error: true, content: 'reported' },
          ],
        },
      });
    });
    return events.filter((event) => event.kind === 'tool' && event.phase === 'end');
  }

  it('这一轮没有被停止：工具自己的失败照旧按失败收场，带它报的正文', async () => {
    expect(await failedEnd(false)).toEqual([
      { kind: 'tool', phase: 'end', callId: 'toolu-1', status: 'error', output: 'reported' },
    ]);
  });

  it('这一轮已被停止：按取消收场，不带正文', async () => {
    expect(await failedEnd(true)).toEqual([
      { kind: 'tool', phase: 'end', callId: 'toolu-1', status: 'cancelled', output: '' },
    ]);
  });
});

describe('Codex：轮次结束时还没收场的工具行', () => {
  const COMMAND = { id: 'item-1', type: 'commandExecution', command: 'ls', status: 'inProgress' };

  /** 一条条目开始后（`completes` 为真则先正常完成）轮次以 `status` 结束；交回这一行的结束帧。 */
  async function finishedRows(
    item: Record<string, unknown>,
    status: 'completed' | 'failed',
    completes = false,
  ) {
    const events = await deliver((delivery) => {
      const codex = new CodexEvents(delivery, BRIDGED);
      codex.start();
      codex.receive('item/started', { item });
      if (completes) {
        codex.receive('item/completed', { item: { ...item, status: 'completed' } });
      }
      codex.receive('turn/completed', { turn: { id: 'turn-1', status, error: null } });
    });
    const presentation = createProviderPresentation('codex', 'turn-a');
    return [
      ...events.flatMap((event) => presentation.project(event).events),
      ...presentation.finish(status),
    ].filter((frame) => frame.type === 'tool.finished');
  }

  it('桥接工具：轮次正常结束，这一行按取消收场，只收一次', async () => {
    const rows = await finishedRows(
      codexItem(TOOL_BRIDGE_SERVER, 'page_open', 'inProgress'),
      'completed',
    );
    expect(rows).toEqual([
      expect.objectContaining({ callId: toolRowId('turn-a', 'item-1'), status: 'cancelled' }),
    ]);
  });

  it('桥接工具：轮次失败结束，这一行同样按取消收场', async () => {
    const rows = await finishedRows(
      codexItem(TOOL_BRIDGE_SERVER, 'page_open', 'inProgress'),
      'failed',
    );
    expect(rows.map((row) => row.status)).toEqual(['cancelled']);
  });

  it('桥接工具已经正常完成：照旧按成功收场，轮次结束不再补一帧', async () => {
    const rows = await finishedRows(
      codexItem(TOOL_BRIDGE_SERVER, 'page_open', 'inProgress'),
      'completed',
      true,
    );
    expect(rows.map((row) => row.status)).toEqual(['ok']);
  });

  it('程序自带的工具：照旧按轮次终态收场', async () => {
    expect((await finishedRows(COMMAND, 'completed')).map((row) => row.status)).toEqual(['ok']);
    expect((await finishedRows(COMMAND, 'failed')).map((row) => row.status)).toEqual(['error']);
  });

  it('别的服务上的工具：照旧按轮次终态收场', async () => {
    const rows = await finishedRows(
      codexItem('other_server', 'page_open', 'inProgress'),
      'completed',
    );
    expect(rows.map((row) => row.status)).toEqual(['ok']);
  });
});
