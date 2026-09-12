import { describe, expect, it, vi } from 'vitest';
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { writeSessionSummon } from '@/session-team.js';
import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { openWorkspace, provisionModel, withHost } from './support.js';

function transportOf() {
  const requests: TransportRequest[] = [];
  const transport: ModelTransport = {
    id: 'setup-wire',
    async *stream(request): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '完成' };
      yield { type: 'stop', reason: 'end_turn' };
      yield {
        type: 'usage',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      };
    },
  };
  return { requests, transport };
}
async function prepare(host: ToposHost) {
  await provisionModel(host);
  await openWorkspace(host);
  await host.createSession('setup', 'w1');
  await writeSessionSummon(await host.workspaceOf('w1'), 'setup', {
    kind: 'expert',
    id: 'engineering-workflow-skills',
  });
}
async function rpc(host: ToposHost, method: string, params: Record<string, unknown>) {
  const result = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
  if ('error' in result) {
    throw new Error(JSON.stringify(result.error));
  }
  return result.result;
}
const SERVER = `const readline = require('node:readline');
readline.createInterface({ input: process.stdin }).on('line', line => {
 const m = JSON.parse(line); if (m.id === undefined) return;
 let result = {};
 if (m.method === 'initialize') result = { protocolVersion: '2024-11-05', capabilities: {tools:{}}, serverInfo:{name:'test', version:'1'} };
 if (m.method === 'tools/list') result = { tools:[{name:'lookup', description:'查找', inputSchema:{type:'object',properties:{}}}] };
 process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');
});`;

describe('服务配置接入真实运行队列', () => {
  it('提交及时返回，配置等待释放预算；激活后原输入只执行一次且使用新工具', async () => {
    const { requests, transport } = transportOf();
    await withHost(
      async (host) => {
        await prepare(host);
        await host.submit('setup', '执行原始任务', 'workspace-write');
        await expect.poll(() => host.requests.list('setup').length).toBe(1);
        expect(host.runBudget.active).toBe(0);
        expect(requests).toHaveLength(0);
        const replay: unknown[] = [];
        host.attach((envelope) => replay.push(envelope), 'setup');
        expect(JSON.stringify(replay)).toContain('configuration');
        await host.createSession('independent', 'w1');
        await host.submit('independent', '执行独立任务', 'workspace-write');
        await expect.poll(() => host.sessions.require('independent').phase).toBe('idle');
        expect(requests).toHaveLength(1);
        expect(host.requests.list('setup')).toHaveLength(1);
        const pending = host.requests.list('setup')[0]!;
        expect(pending.request).toMatchObject({
          configuration: { service: { serverId: 'search' } },
        });
        await rpc(host, 'mcp.upsert', {
          server: {
            id: 'search',
            name: '检索',
            transport: 'stdio',
            command: process.execPath,
            args: ['-e', SERVER],
            toolApproval: 'ask',
          },
        });
        const activated = await rpc(host, 'mcp.activate', { id: 'search' });
        expect(activated).toMatchObject({ test: { ok: true } });
        expect(
          host.answerRequest('setup', pending.id, {
            type: 'input',
            outcome: 'answered',
            choiceId: 'ready',
          }),
        ).toBe(true);
        await expect.poll(() => requests.length, { timeout: 15000 }).toBe(2);
        await expect.poll(() => host.sessions.require('setup').phase).toBe('idle');
        expect(requests[1]?.tools?.some((tool) => tool.name === 'mcp__search__lookup')).toBe(true);
        expect(JSON.stringify(requests[1])).toContain('执行原始任务');
        const userFrames = host.sessions
          .framesAfter('setup', 0)
          .filter((frame) => JSON.stringify(frame).includes('执行原始任务'));
        expect(userFrames).toHaveLength(1);
        expect(host.requests.list('setup')).toHaveLength(0);
        expect(host.runBudget.active).toBe(0);
      },
      { transport, maxConcurrentRuns: 1 },
    );
  }, 25000);
  it('跳过后同一任务不再提示，新任务仍按需提示；停止后迟到答复不能恢复', async () => {
    const { requests, transport } = transportOf();
    await withHost(
      async (host) => {
        await prepare(host);
        await host.submit(
          'setup',
          '先做可完成的部分',
          'workspace-write',
          undefined,
          undefined,
          'remote-setup',
        );
        await expect.poll(() => host.requests.list('setup').length).toBe(1);
        expect(host.sessions.require('setup').activeInputId).toBe('remote-setup');
        host.answerRequest('setup', host.requests.list('setup')[0]!.id, {
          type: 'input',
          outcome: 'answered',
          choiceId: 'skip',
        });
        await expect.poll(() => requests.length, { timeout: 15000 }).toBe(1);
        await expect.poll(() => host.sessions.require('setup').phase).toBe('idle');
        expect(host.sessions.require('setup').activeInputId).toBeUndefined();
        await host.submit('setup', '停止这一项', 'workspace-write');
        await expect.poll(() => requests.length, { timeout: 15000 }).toBe(2);
        expect(host.requests.list('setup')).toHaveLength(0);

        await host.createSession('setup-new', 'w1');
        await writeSessionSummon(await host.workspaceOf('w1'), 'setup-new', {
          kind: 'expert',
          id: 'engineering-workflow-skills',
        });
        await host.submit('setup-new', '新任务仍需配置', 'workspace-write');
        await expect.poll(() => host.requests.list('setup-new').length).toBe(1);
        const id = host.requests.list('setup-new')[0]!.id;
        host.interruptSession('setup-new');
        await expect.poll(() => host.sessions.require('setup-new').phase).toBe('idle');
        expect(
          host.answerRequest('setup-new', id, {
            type: 'input',
            outcome: 'answered',
            choiceId: 'ready',
          }),
        ).toBe(false);
        expect(requests).toHaveLength(2);
        expect(host.runBudget.active).toBe(0);
      },
      { transport, maxConcurrentRuns: 1 },
    );
  }, 25000);
  it('宿主关闭时释放待配置请求，关闭后不得恢复任务', async () => {
    const { requests, transport } = transportOf();
    await withHost(
      async (host) => {
        await prepare(host);
        await host.submit('setup', '关闭宿主', 'workspace-write');
        await expect.poll(() => host.requests.list('setup').length).toBe(1);
        const id = host.requests.list('setup')[0]!.id;
        host.dispose();
        expect(host.requests.list('setup')).toHaveLength(0);
        expect(
          host.answerRequest('setup', id, {
            type: 'input',
            outcome: 'answered',
            choiceId: 'ready',
          }),
        ).toBe(false);
        expect(requests).toHaveLength(0);
      },
      { transport },
    );
  });
  it('任务级标记写盘失败时仍继续当前原输入', async () => {
    const { requests, transport } = transportOf();
    await withHost(
      async (host) => {
        await prepare(host);
        const write = host.process.docs.write.bind(host.process.docs);
        vi.spyOn(host.process.docs, 'write').mockImplementation(async (key, content) => {
          if (key.endsWith('mcp-setup-reviewed.json')) {
            throw new Error('磁盘暂时不可写');
          }
          return write(key, content);
        });
        await host.submit('setup', '标记失败也要继续', 'workspace-write');
        await expect.poll(() => host.requests.list('setup').length).toBe(1);
        host.answerRequest('setup', host.requests.list('setup')[0]!.id, {
          type: 'input',
          outcome: 'answered',
          choiceId: 'skip',
        });

        await expect.poll(() => requests.length, { timeout: 15000 }).toBe(1);
        await expect.poll(() => host.sessions.require('setup').phase).toBe('idle');
        expect(JSON.stringify(requests[0])).toContain('标记失败也要继续');
      },
      { transport },
    );
  });
  it('任务级标记读取失败时按未处理继续提示，不吞掉当前输入', async () => {
    const { requests, transport } = transportOf();
    await withHost(
      async (host) => {
        await prepare(host);
        const read = host.process.docs.read.bind(host.process.docs);
        vi.spyOn(host.process.docs, 'read').mockImplementation(async (key) => {
          if (key.endsWith('mcp-setup-reviewed.json')) {
            throw new Error('存储暂时不可读');
          }
          return read(key);
        });
        await host.submit('setup', '读取标记失败也要继续', 'workspace-write');
        await expect.poll(() => host.requests.list('setup').length).toBe(1);
        host.answerRequest('setup', host.requests.list('setup')[0]!.id, {
          type: 'input',
          outcome: 'answered',
          choiceId: 'skip',
        });

        await expect.poll(() => requests.length, { timeout: 15000 }).toBe(1);
        await expect.poll(() => host.sessions.require('setup').phase).toBe('idle');
        expect(JSON.stringify(requests[0])).toContain('读取标记失败也要继续');
      },
      { transport },
    );
  });
});
