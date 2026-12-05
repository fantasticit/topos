/**
 * S6 接线：轮次上的工具端口经本机工具桥交给 Codex。
 *
 *  - 从任务管理器的真实入口：引擎会话的一句 → 任务执行取端口放进轮次 → Codex 适配器在线程配置里
 *    下发工具服务 → 按那份配置去连（用例代替 app-server 去连）→ 这一轮的端口收到调用。
 *  - 从引擎运行时（`createExternalOwnedRuntime`）：运行时自己建的那份工具桥接在 Codex 适配器上，
 *    运行时收场时监听关闭。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, openSessionContext, openWorkspaceContext } from '@topos/core';
import { describe, expect, it, vi } from 'vitest';

import { createDirectSubmitter } from '@/direct.js';
import { createExternalOwnedRuntime } from '@/node/host-runtime.js';
import type { ProviderToolDescriptor, ProviderTurn } from '@/ports.js';
import { createCodexAdapter } from '@/providers/codex.js';
import { CodexHosts } from '@/providers/codex-thread.js';
import { CodexToolBridge } from '@/providers/codex-tool-bridge.js';
import { TOOL_BRIDGE_SERVER } from '@/providers/tool-bridge.js';
import { bindExternalSession } from '@/session-binding.js';
import { createExternalManager } from '@/task-manager.js';
import { fakeAppServer, type FakeAppServer } from '@test/fixtures/engine/fake-codex-app-server.js';
import { fakeToolsPort } from '@test/fixtures/engine/fake-tools-port.js';
import { callMeta, mcpPost, toolCall } from '@test/fixtures/engine/mcp-http-client.js';
import { managerFixture } from '@test/manager-fixture.js';

const PAGE: ProviderToolDescriptor = {
  name: 'page_open',
  description: '打开一个页面',
  inputSchema: { type: 'object', properties: { url: { type: 'string' } } },
};

/** 发给 app-server 的线程配置里工具服务的地址与令牌。 */
function mountOf(server: FakeAppServer) {
  const config = server.requestsOf('thread/start')[0]?.params?.config as {
    mcp_servers?: Record<string, { url: string; http_headers: { authorization: string } }>;
  };
  const entry = config.mcp_servers?.[TOOL_BRIDGE_SERVER];
  return entry === undefined
    ? undefined
    : { url: entry.url, token: entry.http_headers.authorization.replace(/^Bearer /u, '') };
}

async function heldTurn(server: FakeAppServer) {
  await vi.waitFor(() => expect(server.processes[0]?.turns).toHaveLength(1));
  return server.processes[0]!.turns[0]!;
}

describe('Codex 引擎会话的工具桥接线', () => {
  it('任务管理器入口：这一轮的端口经线程配置里的工具服务收到调用', async () => {
    const fixture = managerFixture();
    const server = fakeAppServer({ hold: true });
    const toolBridge = new CodexToolBridge();
    const codex = createCodexAdapter(
      server,
      {},
      { hosts: new CodexHosts({ supervisor: server, env: {}, toolBridge }) },
    );
    const port = fakeToolsPort([PAGE]);
    const manager = createExternalManager({
      ...fixture.options,
      adapters: { codex, claude: codex },
      toolsFor: () => port,
    });
    fixture.connect(manager.executor);
    await bindExternalSession(fixture.docs, {
      engine: 'external',
      userId: 'local',
      workspaceId: 'workspace',
      sessionId: 'engine-session',
      agent: 'engine:codex',
      project: fixture.request.project,
      engineModel: {
        engineId: 'codex',
        ref: 'codex:gpt-a',
        model: 'gpt-a',
        permission: 'ask-outside',
      },
    });
    try {
      const task = await createDirectSubmitter(manager)(
        'engine-session',
        'workspace',
        '打开页面',
        async () => true,
      );
      const turn = await heldTurn(server);
      const mount = mountOf(server)!;
      const reply = await mcpPost(
        mount.url,
        toolCall(2, 'page_open', { url: 'u' }, callMeta(turn.threadId, turn.turnId, 'exec-1')),
        { token: mount.token },
      );
      expect(reply.json).toMatchObject({ result: { isError: false } });
      expect(port.calls).toMatchObject([
        { name: 'page_open', input: { url: 'u' }, callId: 'exec-1' },
      ]);
      server.processes[0]!.complete(turn.threadId, turn.turnId);
      await manager.wait(task.id, 'engine-session');
    } finally {
      await manager.dispose();
      await codex.dispose?.();
      await toolBridge.dispose();
    }
  });

  it('引擎运行时：自建的工具桥接在 Codex 适配器上，收场时监听关闭', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-codex-tools-'));
    const processContext = createProcessContext({ home, homedir: home });
    const server = fakeAppServer({ hold: true });
    const open = (workspaceId: string) =>
      openWorkspaceContext(processContext, { userId: 'local', workspaceId, createIfMissing: true });
    const runtime = createExternalOwnedRuntime({
      context: processContext,
      userId: 'local',
      lifecycleId: 'lifecycle',
      pid: process.pid,
      env: {},
      processes: { access: { launch: (options) => server.launch(options) }, close: async () => {} },
      ownerAlive: () => false,
      openWorkspace: open,
      openSession: async (workspaceId, sessionId) =>
        openSessionContext(await open(workspaceId), { sessionId }),
      abortConversations: () => undefined,
      emitWork: () => () => undefined,
      notify: () => undefined,
      audit: async () => undefined,
    });
    const port = fakeToolsPort([PAGE]);
    const turn: ProviderTurn = {
      profile: {
        id: 'engine:codex',
        name: 'Codex',
        provider: 'codex',
        command: 'codex',
        enabled: true,
        effort: 'low',
      },
      cwd: home,
      prompt: 'go',
      sessionKey: 'task-1',
      access: { level: 'workspace-write' },
      tools: port,
      signal: new AbortController().signal,
      async emit() {},
    };
    let closed = false;
    try {
      const running = runtime.adapters.codex.run(turn);
      const held = await heldTurn(server);
      const mount = mountOf(server)!;
      await mcpPost(
        mount.url,
        toolCall(2, 'page_open', {}, callMeta(held.threadId, held.turnId, 'exec-1')),
        { token: mount.token },
      );
      expect(port.calls.map((call) => call.callId)).toEqual(['exec-1']);
      server.processes[0]!.complete(held.threadId, held.turnId);
      await running;
      await runtime.close();
      closed = true;
      await expect(
        mcpPost(mount.url, { jsonrpc: '2.0', id: 3, method: 'ping' }, { token: mount.token }),
      ).rejects.toThrow();
    } finally {
      if (!closed) {
        await runtime.close();
      }
      processContext.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});
