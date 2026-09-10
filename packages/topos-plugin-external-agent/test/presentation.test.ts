import { expect, it } from 'vitest';
import { createProviderPresentation, providerThought } from '@/presentation.js';

it.each(['Bash', 'PowerShell'])('命令工具 %s 使用执行类别', (name) => {
  const mapper = createProviderPresentation('claude', 'turn');
  expect(
    mapper.observe({ type: 'tool_use', id: 'command', name, input: { command: 'list' } }).events,
  ).toEqual([expect.objectContaining({ type: 'tool.started', kind: 'exec', name })]);
});

it('Codex 命令和文件变更以同一工具标识逐步输出，不显示未知和内部推理事件', () => {
  const mapper = createProviderPresentation('codex', 'turn');
  const started = mapper.observe({
    method: 'item/started',
    params: {
      item: { id: 'command', type: 'commandExecution', command: 'list', status: 'inProgress' },
    },
  });
  expect(started.events).toContainEqual(
    expect.objectContaining({ type: 'tool.started', callId: 'turn:command' }),
  );
  expect(
    mapper.observe({
      method: 'item/commandExecution/outputDelta',
      params: { itemId: 'command', delta: 'OUTPUT' },
    }).events,
  ).toEqual([{ type: 'tool.progress', callId: 'turn:command', text: 'OUTPUT' }]);
  expect(
    mapper.observe({
      id: 'command',
      type: 'commandExecution',
      command: 'list',
      status: 'completed',
      aggregatedOutput: 'OUTPUT',
    }).events,
  ).toEqual([
    expect.objectContaining({ type: 'tool.finished', callId: 'turn:command', status: 'ok' }),
  ]);
  const files = mapper.observe({
    id: 'write',
    type: 'fileChange',
    status: 'completed',
    changes: [{ path: 'index.html', kind: { type: 'add' }, diff: 'NEW_CONTENT' }],
  });
  expect(files.files).toEqual(['index.html']);
  expect(files.events).toContainEqual(
    expect.objectContaining({
      type: 'tool.progress',
      text: expect.stringContaining('NEW_CONTENT'),
    }),
  );
  expect(mapper.observe({ type: 'reasoning', text: 'PRIVATE' })).toEqual({ events: [], files: [] });
});

it('Codex 命令失败只显示命令警告，外部 Agent 可继续执行', () => {
  const mapper = createProviderPresentation('codex', 'turn');
  mapper.observe({
    method: 'item/started',
    params: {
      item: {
        id: 'command',
        type: 'commandExecution',
        command: 'git status',
        status: 'inProgress',
      },
    },
  });
  const result = mapper.observe({
    id: 'command',
    type: 'commandExecution',
    command: 'git status',
    status: 'failed',
    aggregatedOutput: 'fatal: not a git repository',
  });
  expect(result.events).toContainEqual(
    expect.objectContaining({ type: 'tool.finished', callId: 'turn:command', status: 'ok' }),
  );
  expect(result.events).toContainEqual(
    expect.objectContaining({
      type: 'tool.progress',
      text: expect.stringContaining('外部 Agent 继续'),
    }),
  );
});

it('Codex 协议只发命令输出没有完成事件时，轮次成功会正常收束工具', () => {
  const mapper = createProviderPresentation('codex', 'turn');
  mapper.observe({
    method: 'item/started',
    params: {
      item: { id: 'command', type: 'commandExecution', command: 'check', status: 'inProgress' },
    },
  });
  expect(mapper.finish('completed')).toEqual([
    expect.objectContaining({ type: 'tool.finished', callId: 'turn:command', status: 'ok' }),
  ]);
});

it('Claude 工具输入和结果关联，失败不宣告文件写入且取消会结束未完成工具', () => {
  const mapper = createProviderPresentation('claude', 'turn');
  expect(
    mapper.observe({
      type: 'tool_use',
      id: 'write',
      name: 'Write',
      input: { file_path: 'index.html', content: 'BODY' },
    }).events,
  ).toContainEqual(expect.objectContaining({ type: 'tool.started', name: 'Write' }));
  const failed = mapper.observe({
    type: 'user',
    message: {
      content: [{ type: 'tool_result', tool_use_id: 'write', is_error: true, content: 'FAILED' }],
    },
  });
  expect(failed.files).toEqual([]);
  expect(failed.events).toContainEqual(
    expect.objectContaining({ type: 'tool.finished', status: 'error' }),
  );
  mapper.observe({ type: 'tool_use', id: 'read', name: 'Read', input: {} });
  expect(mapper.finish('cancelled')).toEqual([
    expect.objectContaining({ type: 'tool.finished', status: 'cancelled' }),
  ]);
  const pending = createProviderPresentation('claude', 'pending-turn');
  pending.observe({
    type: 'content_block_start',
    index: 0,
    content_block: { type: 'tool_use', id: 'write', name: 'Write' },
  });
  expect(pending.finish('cancelled')).toEqual([
    expect.objectContaining({
      callId: 'pending-turn:write',
      type: 'tool.finished',
      status: 'cancelled',
    }),
  ]);
});

it('Claude 完整参数由流式块组装，工具结果能够结束同一调用', () => {
  const mapper = createProviderPresentation('claude', 'turn');
  mapper.observe({
    type: 'content_block_start',
    index: 1,
    content_block: { type: 'tool_use', id: 'read', name: 'Read' },
  });
  for (const partial_json of ['{"file_', 'path":"index.html"}']) {
    mapper.observe({
      type: 'content_block_delta',
      index: 1,
      delta: { type: 'input_json_delta', partial_json },
    });
  }
  expect(mapper.observe({ type: 'content_block_stop', index: 1 }).events).toContainEqual(
    expect.objectContaining({
      type: 'tool.started',
      input: { file_path: 'index.html' },
      callId: 'turn:read',
    }),
  );
  expect(
    mapper.observe({
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: 'read', content: 'BODY' }] },
    }).events,
  ).toContainEqual(expect.objectContaining({ type: 'tool.finished', status: 'ok' }));
});

it('只提取公开思考分片与摘要，不展示签名和未公开推理项', () => {
  expect(
    providerThought({
      type: 'content_block_delta',
      delta: { type: 'thinking_delta', thinking: 'PUBLIC_THOUGHT' },
    }),
  ).toBe('PUBLIC_THOUGHT');
  expect(
    providerThought({
      method: 'item/reasoning/summaryTextDelta',
      params: { delta: 'PUBLIC_SUMMARY' },
    }),
  ).toBe('PUBLIC_SUMMARY');
  expect(
    providerThought({
      type: 'content_block_delta',
      delta: { type: 'signature_delta', signature: 'OPAQUE_SIGNATURE' },
    }),
  ).toBeUndefined();
  expect(providerThought({ type: 'reasoning', text: 'PRIVATE' })).toBeUndefined();
});
