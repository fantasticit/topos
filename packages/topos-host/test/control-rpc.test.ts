import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const EXPERT = JSON.stringify({ name: 'demo', description: 'd' });

describe('控制面资产与资料库 RPC', () => {
  it('skill/expert/workflow 的读写枚举走约定目录', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'skill.write',
        params: { name: 'alpha', body: '# A' },
      });
      const skill = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'skill.read',
        params: { name: 'alpha' },
      });
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: 'expert.write',
        params: { name: 'demo', body: EXPERT },
      });
      const experts = await dispatchControl(host, { jsonrpc: '2.0', id: 4, method: 'expert.list' });
      const expert = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 5,
        method: 'expert.read',
        params: { name: 'demo' },
      });
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 6,
        method: 'workflow.write',
        params: { name: 'flow', body: '# flow' },
      });
      const workflows = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 7,
        method: 'workflow.list',
      });
      const workflow = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 8,
        method: 'workflow.read',
        params: { name: 'flow' },
      });
      expect([
        'result' in skill,
        // 专家清单是 `{name, description?}`——界面要看得见描述，不是只有模型看得见。
        'result' in experts &&
          Array.isArray(experts.result) &&
          experts.result.some((row: { name?: string }) => row.name === 'demo'),
        'result' in expert,
        'result' in workflows &&
          Array.isArray(workflows.result) &&
          workflows.result.includes('flow'),
        'result' in workflow,
      ]).toEqual([true, true, true, true, true]);
    });
  });

  it('library.search 列出可用项，retrieve 成功返回无 URL 载荷', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      const published = await workspace.artifacts.publish({
        name: 'keep.bin',
        origin: { sessionId: 's1', runId: 'r1', via: 'publish' },
        content: new Uint8Array([1, 2, 3]),
      });
      const search = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'library.search',
      });
      const retrieve = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: 'library.retrieve',
        params: { id: published.id },
      });
      expect([
        'result' in search && Array.isArray(search.result) && search.result.length > 0,
        'result' in retrieve && !JSON.stringify(retrieve.result).includes('http'),
      ]).toEqual([true, true]);
    });
  });

  it('library.search-all 带着 kind 只回该类型', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      await workspace.artifacts.publish({
        name: 'notes.md',
        origin: { sessionId: 's1', runId: 'r1', via: 'publish' },
        content: new TextEncoder().encode('# n'),
      });
      await workspace.artifacts.publish({
        name: 'chart.png',
        origin: { sessionId: 's1', runId: 'r1', via: 'publish' },
        content: new Uint8Array([1, 2, 3, 4]),
        mediaType: 'image/png',
      });
      const filtered = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'library.search-all',
        params: { kind: 'image' },
      });
      expect(
        'result' in filtered &&
          Array.isArray(filtered.result) &&
          filtered.result.map((row: { name?: string }) => row.name),
      ).toEqual(['chart.png']);
    });
  });

  it('session/model/plugin/shutdown 经 JSON-RPC', async () => {
    await withHost(async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      const created = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'session.create',
        params: { sessionId: 'rpc-s', workspaceId: 'w1' },
      });
      const models = await dispatchControl(host, { jsonrpc: '2.0', id: 2, method: 'model.list' });
      const okDir = host.process.layout.plugin('demo-plugin');
      await host.process.docs.write(
        `${okDir}/package.json`,
        JSON.stringify({
          name: 'demo-plugin',
          version: '1.0.0',
          topos: {
            name: 'demo',
            description: 'd',
            capabilities: ['workspace-read'],
            contributions: ['tools'],
            activation: ['onToolCall'],
            entry: 'index.js',
            // 贡献工具就得把工具写在清单里：宿主要在不跑它的前提下建出工具表。
            tools: [
              {
                name: 'demo_x',
                description: '干点什么',
                inputSchema: { type: 'object', properties: {} },
              },
            ],
          },
        }),
      );
      const audit = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: 'plugin.audit',
        params: { id: 'demo-plugin' },
      });
      const answered = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 6,
        method: 'session.answer',
        params: { sessionId: 'rpc-s', approvalId: 'nope', decision: 'rejected' },
      });
      const archived = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 4,
        method: 'session.archive',
        params: { sessionId: 'rpc-s' },
      });
      const missingModel = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 7,
        method: 'model.select',
        params: { profileId: 'missing' },
      });
      const badSandbox = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 5,
        method: 'session.submit',
        params: { sessionId: 'gone', text: 'x', sandboxMode: 'danger-full-access' },
      });
      const unavailable = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 8,
        method: 'session.answer',
        params: { sessionId: 'rpc-s', approvalId: 'nope', decision: 'unavailable' },
      });
      expect([
        'result' in created,
        'result' in models,
        'result' in audit,
        'result' in archived,
        'result' in answered,
        'error' in missingModel,
        'error' in badSandbox,
        'error' in unavailable,
      ]).toEqual([true, true, true, true, true, true, true, true]);
    });
  });

  it('session.answer 看 hub 存档类型，客户端把提问答成 allowed-once 失败', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('rpc-s', 'w1');
      const hub = host.requests;
      const pending = hub.parkInput('rpc-s', 'q1', { type: 'input', prompt: '?' });
      const wrong = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 20,
        method: 'session.answer',
        params: { sessionId: 'rpc-s', approvalId: 'q1', decision: 'allowed-once' },
      });
      expect('result' in wrong && (wrong as { result: { ok: boolean } }).result.ok).toBe(false);
      const ok = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 21,
        method: 'session.answer',
        params: { sessionId: 'rpc-s', requestId: 'q1', outcome: 'answered', value: 'x' },
      });
      expect('result' in ok && (ok as { result: { ok: boolean } }).result.ok).toBe(true);
      await expect(pending).resolves.toMatchObject({ outcome: 'answered', value: 'x' });
    });
  });
});
