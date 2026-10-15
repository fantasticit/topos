import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { ExternalManager, upsertExternalProfile } from '@topos/plugin-external-agent';
import { ToposHost } from '../fixtures/external-test-host.js';
import { externalCall, externalTasks } from '../fixtures/external-owner.js';

afterEach(() => vi.restoreAllMocks());

it('恢复失败可重试，清理失败也释放监督器与会话；原生列表不被恢复错误阻断', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-recovery-close-'));
  const supervisor = { launch: vi.fn(), dispose: vi.fn(async () => undefined) };
  const host = new ToposHost({ home, homedir: home, processSupervisor: supervisor });
  try {
    const recover = vi
      .spyOn(ExternalManager.prototype, 'recover')
      .mockRejectedValue(new Error('RECOVER_FAILED'));
    await host.createWorkspace('workspace', '工作空间');
    await host.createSession('native', 'workspace');
    // 任务控制面先等运行时恢复完：恢复失败如实报，下一次调用重新恢复。
    await expect(externalTasks(host, 'native', 'workspace')).rejects.toThrow('RECOVER_FAILED');
    expect((await host.listSessions('workspace')).map((session) => session.sessionId)).toContain(
      'native',
    );
    recover.mockResolvedValue(undefined);
    await expect(externalTasks(host, 'native', 'workspace')).resolves.toEqual([]);
    await upsertExternalProfile(host.process.docs, {
      id: 'codex',
      name: 'Codex',
      provider: 'codex',
      command: 'codex',
      enabled: true,
    });
    // 会话打开失败不被缓存：同一条会话下一次绑定照常打开。
    await host.createSession('external', 'workspace');
    vi.spyOn(host, 'workspaceOf').mockRejectedValueOnce(new Error('OPEN_TEMPORARY_FAILURE'));
    const engine = {
      workspaceId: 'workspace',
      sessionId: 'external',
      agent: 'codex',
      project: home,
    };
    await expect(externalCall(host, 'external-agent.session.bind', engine)).rejects.toThrow(
      'OPEN_TEMPORARY_FAILURE',
    );
    await expect(externalCall(host, 'external-agent.session.bind', engine)).resolves.toEqual({
      sessionId: 'external',
      workspaceId: 'workspace',
    });
    vi.spyOn(ExternalManager.prototype, 'dispose').mockRejectedValue(new Error('DISPOSE_FAILED'));
    await expect(host.closePluginDataScopes()).rejects.toBeInstanceOf(AggregateError);
    expect(supervisor.dispose).not.toHaveBeenCalled();
  } finally {
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
