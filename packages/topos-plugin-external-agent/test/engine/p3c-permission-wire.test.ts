/**
 * P3-C 接线：从任务管理器的真实入口，越界询问档的 Codex 引擎会话把 thread 配成 `on-request` + `user`，
 * 原生命令审批经组合根按任务给出的申请端口出卡，允许后回原 id 的 `accept`。组合根不给端口时照旧
 * `never`，原生审批一律 `decline`、不出卡。
 */
import { describe, expect, it, vi } from 'vitest';

import { createDirectSubmitter } from '@/direct.js';
import type { ProviderPermissionPort } from '@/ports.js';
import { createCodexAdapter } from '@/providers/codex.js';
import { bindExternalSession } from '@/session-binding.js';
import { createExternalManager } from '@/task-manager.js';
import { fakeAppServer } from '@test/fixtures/engine/fake-codex-app-server.js';
import { fakePermissionPort } from '@test/fixtures/engine/fake-permission-port.js';
import { managerFixture } from '@test/manager-fixture.js';

async function rig(port: ProviderPermissionPort | undefined) {
  const fixture = managerFixture();
  const server = fakeAppServer({ hold: true });
  const codex = createCodexAdapter(server, {});
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { codex, claude: codex, gemini: codex, antigravity: codex },
    ...(port === undefined ? {} : { permissionFor: () => port }),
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
  const submit = createDirectSubmitter(manager, async () => []);
  const task = await submit('engine-session', 'workspace', '写到工作区外', async () => true);
  const done = manager.wait(task.id, 'engine-session');
  await vi.waitFor(() => expect(server.processes[0]?.turns).toHaveLength(1));
  const process = server.processes[0]!;
  const { threadId, turnId } = process.turns[0]!;
  process.request(0, 'item/commandExecution/requestApproval', {
    threadId,
    turnId,
    itemId: 'item-1',
    startedAtMs: 1,
    command: 'touch ../outside.txt',
  });
  const finish = async () => {
    process.complete(threadId, turnId);
    await done;
    await manager.dispose();
    await codex.dispose?.();
  };
  return { server, process, finish };
}

describe('Codex 引擎会话的原生审批接线', () => {
  it('组合根给端口：on-request + user，审批经端口出卡，允许回 accept', async () => {
    const port = fakePermissionPort();
    const { server, process, finish } = await rig(port);
    try {
      expect(server.requestsOf('thread/start')[0]!.params).toMatchObject({
        sandbox: 'workspace-write',
        approvalPolicy: 'on-request',
        approvalsReviewer: 'user',
      });
      await vi.waitFor(() => expect(port.asks).toHaveLength(1));
      expect(port.asks[0]!.request.category).toBe('command');
      port.asks[0]!.settle('allowed-once');
      await vi.waitFor(() =>
        expect(process.replies).toEqual([{ id: 0, result: { decision: 'accept' } }]),
      );
    } finally {
      await finish();
    }
  });

  it('组合根不给端口：never，原生审批 decline、不出卡', async () => {
    const { server, process, finish } = await rig(undefined);
    try {
      expect(server.requestsOf('thread/start')[0]!.params).toMatchObject({
        approvalPolicy: 'never',
      });
      await vi.waitFor(() =>
        expect(process.replies).toEqual([{ id: 0, result: { decision: 'decline' } }]),
      );
    } finally {
      await finish();
    }
  });
});
