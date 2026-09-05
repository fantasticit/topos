import { openSessionLog, type SessionEvent } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { JsonRpcResponse } from '@/types.js';

import { openWorkspace, SAMPLE_PROFILE, withHost } from './support.js';

function resultOf(response: JsonRpcResponse) {
  if (!('result' in response)) {
    throw new Error(`RPC 失败：${JSON.stringify(response)}`);
  }
  return response.result as {
    estimatedTokens: number;
    limitTokens: number;
    limitSource: string;
    parts: readonly { kind: string; estimatedTokens: number }[];
  };
}

describe('session.context-usage', () => {
  it('依据最近运行的实际参数计入或排除历史思考内容', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      const log = openSessionLog({ store: workspace.events, sessionId: 's1' });
      await log.append([
        { type: 'user.message', text: '分析' },
        { type: 'assistant.message', text: '答复', reasoning: 'x'.repeat(120_000) },
      ]);
      const usages: number[] = [];
      for (const enabled of [true, false]) {
        await log.append([
          {
            type: 'run.model',
            runId: String(enabled),
            model: 'demo',
            thinking: { toggle: { parameter: 'thinking.type', enabled } },
          },
        ]);
        usages.push(
          resultOf(
            await dispatchControl(host, {
              jsonrpc: '2.0',
              id: 1,
              method: 'session.context-usage',
              params: { workspaceId: 'w1', sessionId: 's1' },
            }),
          ).estimatedTokens,
        );
      }
      expect(usages[0]).toBeGreaterThan(30_000);
      expect(usages[1]).toBeLessThan(30);
    });
  });

  it('从模型实际可见历史与工具定义折出当前上下文明细', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.upsertModel({ ...SAMPLE_PROFILE, contextWindow: 200_000 }, 'secret-key');
      await host.selectModel('p1');
      const workspace = await host.workspaceOf('w1');
      const events = [
        { type: 'system.prompt', text: '系统规则'.repeat(100) },
        { type: 'run.model', runId: 'r1', model: 'demo', profileId: 'p1' },
        {
          type: 'run.tools',
          runId: 'r1',
          tools: [
            {
              name: 'Read',
              description: '读取文件',
              inputSchema: { type: 'object', properties: {} },
            },
          ],
        },
        { type: 'user.message', text: '请分析这份资料'.repeat(30) },
        { type: 'assistant.message', text: '正在分析' },
        { type: 'tool.result', callId: 'c1', name: 'Read', output: '资料内容'.repeat(40) },
      ] as const satisfies readonly SessionEvent[];
      await openSessionLog({ store: workspace.events, sessionId: 's1' }).append(events);

      const usage = resultOf(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'session.context-usage',
          params: { workspaceId: 'w1', sessionId: 's1' },
        }),
      );

      expect(usage.limitTokens).toBe(200_000);
      expect(usage.limitSource).toBe('configured');
      expect(usage.estimatedTokens).toBeGreaterThan(0);
      expect(
        usage.parts.filter((part) => part.estimatedTokens > 0).map((part) => part.kind),
      ).toEqual(['system', 'conversation', 'tools']);
    });
  });
});
