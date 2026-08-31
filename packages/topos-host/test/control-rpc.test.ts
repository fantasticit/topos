import { describe, expect, it } from 'vitest';
import { openSessionLog } from '@topos/core';
import { childSessionIdOf } from '@topos/plugin-subagent';

import { dispatchControl } from '@/control.js';
import {
  SUBAGENT_COMMUNICATION_SERVICE,
  sendAgentCollaborationMessage,
  type CollaborationBroker,
} from '@topos/plugin-subagent/node';
import { hostControlFacts } from '@/plugin-adapter.js';

import { openWorkspace, provisionModel, publishDelivered, withHost } from './support.js';

const EXPERT = JSON.stringify({ name: 'demo', description: 'd' });

describe('控制面资产与资料库 RPC', () => {
  it('运行中的子代理可以在安全边界向主理 Agent 发送协作消息', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('parent-agent', 'w1');
      const workspace = await host.workspaceOf('w1');
      const parent = openSessionLog({ store: workspace.events, sessionId: 'parent-agent' });
      await parent.append([{ type: 'run.model', runId: 'parent-run', model: 'm' }]);
      const childSessionId = childSessionIdOf('parent-agent', 'researcher');
      const child = openSessionLog({ store: workspace.events, sessionId: childSessionId });
      await child.append([
        { type: 'session.started', sessionId: childSessionId },
        { type: 'run.model', runId: 'child-run', model: 'm' },
      ]);
      const broker = await (
        await hostControlFacts(host).openSession('w1', 'parent-agent')
      ).services.resolve<CollaborationBroker>(SUBAGENT_COMMUNICATION_SERVICE);
      const close = broker.open('parent-agent');

      const sent = await sendAgentCollaborationMessage({
        workspace,
        sessionId: 'parent-agent',
        senderSessionId: childSessionId,
        targetSessionId: 'parent-agent',
        body: '阶段结论已经就绪',
        id: 'agent-message-1',
        now: 100,
        runId: 'child-run',
        broker,
      });
      const claimed = broker.claim('parent-agent');
      close();

      expect(sent).toMatchObject({ status: 'queued' });
      expect(claimed).toHaveLength(1);
      expect(claimed[0]).toMatchObject({
        type: 'user.message',
        collaborationMessageId: 'agent-message-1',
      });
    });
  });

  it('协作 RPC 列出子代理、投递消息并从父会话账本读回历史', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('parent-1', 'w1');
      const workspace = await host.workspaceOf('w1');
      const childSessionId = childSessionIdOf('parent-1', 'agent-1');
      const child = openSessionLog({ store: workspace.events, sessionId: childSessionId });
      await child.append([
        { type: 'session.started', sessionId: childSessionId },
        { type: 'run.model', runId: 'child-run', model: 'm' },
      ]);
      const broker = await (
        await hostControlFacts(host).openSession('w1', 'parent-1')
      ).services.resolve<CollaborationBroker>(SUBAGENT_COMMUNICATION_SERVICE);
      const close = broker.open(childSessionId);
      const closeParent = broker.open('parent-1');

      const listed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 30,
        method: '@topos/plugin-subagent.collaboration-list',
        params: { sessionId: 'parent-1' },
      });
      const sent = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 31,
        method: '@topos/plugin-subagent.collaboration-send',
        params: {
          sessionId: 'parent-1',
          targetSessionId: childSessionId,
          intent: 'context',
          body: '补充来源',
          messageId: 'message-1',
        },
      });
      const history = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 32,
        method: '@topos/plugin-subagent.collaboration-history',
        params: { sessionId: 'parent-1' },
      });
      const claimed = broker.claim(childSessionId);
      await sendAgentCollaborationMessage({
        workspace,
        sessionId: 'parent-1',
        senderSessionId: childSessionId,
        targetSessionId: 'parent-1',
        body: '已按补充来源继续执行。',
        id: 'reply-1',
        replyTo: 'message-1',
        now: Date.now(),
        runId: 'child-run',
        broker,
      });
      const repliedHistory = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 33,
        method: '@topos/plugin-subagent.collaboration-history',
        params: { sessionId: 'parent-1' },
      });
      close();
      closeParent();

      expect('result' in listed && Array.isArray(listed.result)).toBe(true);
      expect('result' in sent && (sent.result as { status?: string }).status).toBe('queued');
      expect('result' in history && Array.isArray(history.result) && history.result).toHaveLength(
        1,
      );
      expect(claimed).toHaveLength(1);
      expect(claimed[0]).toMatchObject({
        type: 'user.message',
        collaborationMessageId: expect.any(String),
        at: expect.any(Number),
      });
      expect(claimed[0]?.type === 'user.message' ? claimed[0].text : '').toContain('补充来源');
      const replyRows =
        'result' in repliedHistory && Array.isArray(repliedHistory.result)
          ? repliedHistory.result
          : [];
      expect(replyRows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'message-1', status: 'replied' }),
          expect.objectContaining({ id: 'reply-1', replyTo: 'message-1' }),
        ]),
      );
    });
  });

  it('skill/expert/workflow 的读写枚举走约定目录', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: '@topos/plugin-skill.write',
        params: { name: 'alpha', body: '# A' },
      });
      const skill = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: '@topos/plugin-skill.read',
        params: { name: 'alpha' },
      });
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: '@topos/plugin-subagent.expert-write',
        params: { name: 'demo', body: EXPERT },
      });
      const experts = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 4,
        method: '@topos/plugin-subagent.expert-list',
      });
      const expert = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 5,
        method: '@topos/plugin-subagent.expert-read',
        params: { name: 'demo' },
      });
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 6,
        method: '@topos/plugin-workflow.write',
        params: { name: 'flow', body: '# flow' },
      });
      const workflows = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 7,
        method: '@topos/plugin-workflow.list',
      });
      const workflow = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 8,
        method: '@topos/plugin-workflow.read',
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
      const published = await publishDelivered(host, 'w1', 'keep.bin', {
        content: new Uint8Array([1, 2, 3]),
      });
      const search = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: '@topos/plugin-artifact.search',
      });
      const retrieve = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 2,
        method: '@topos/plugin-artifact.retrieve',
        params: { id: published.id },
      });
      expect([
        'result' in search && Array.isArray(search.result) && search.result.length > 0,
        'result' in search &&
          Array.isArray(search.result) &&
          search.result.some((row: { runId?: string }) => row.runId === 'r1'),
        'result' in retrieve && !JSON.stringify(retrieve.result).includes('http'),
      ]).toEqual([true, true, true]);
    });
  });

  it('library.search-all 带着 kind 只回该类型', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await publishDelivered(host, 'w1', 'notes.md', {
        content: new TextEncoder().encode('# n'),
      });
      await publishDelivered(host, 'w1', 'chart.png', {
        content: new Uint8Array([1, 2, 3, 4]),
        mediaType: 'image/png',
      });
      const filtered = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: '@topos/plugin-artifact.search-all',
        params: { kind: 'image' },
      });
      expect(
        'result' in filtered &&
          Array.isArray(filtered.result) &&
          filtered.result.map((row: { name?: string }) => row.name),
      ).toEqual(['chart.png']);
    });
  });

  it('session/model/shutdown 经 JSON-RPC', async () => {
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
        // 词汇表外的档位。**不用 `danger-full-access` 当这个反例**：那一档现在
        // 是合法的（见 `sandbox-full-access.test.ts`），拿它做反例只会在它被接通
        // 的那天变成一条自相矛盾的用例。
        params: { sessionId: 'gone', text: 'x', sandboxMode: 'anything-goes' },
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
        'result' in archived,
        'result' in answered,
        'error' in missingModel,
        'error' in badSandbox,
        'error' in unavailable,
      ]).toEqual([true, true, true, true, true, true, true]);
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
