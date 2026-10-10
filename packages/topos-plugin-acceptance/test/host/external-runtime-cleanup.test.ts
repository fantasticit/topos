import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { ExternalManager } from '@topos/plugin-external-agent';
import { ToposHost } from '../fixtures/external-test-host.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';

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
    const runtime = externalRuntimeFor(host);
    await expect(runtime.ready).rejects.toThrow('RECOVER_FAILED');
    expect((await host.listSessions('workspace')).map((session) => session.sessionId)).toContain(
      'native',
    );
    recover.mockResolvedValue(undefined);
    await runtime.ready;
    vi.spyOn(host, 'workspaceOf').mockRejectedValueOnce(new Error('OPEN_TEMPORARY_FAILURE'));
    await expect(runtime.openSession('workspace', 'external')).rejects.toThrow(
      'OPEN_TEMPORARY_FAILURE',
    );
    const session = await runtime.openSession('workspace', 'external');
    vi.spyOn(ExternalManager.prototype, 'dispose').mockRejectedValue(new Error('DISPOSE_FAILED'));
    await expect(host.closePluginDataScopes()).rejects.toBeInstanceOf(AggregateError);
    expect(supervisor.dispose).not.toHaveBeenCalled();
    expect(session.disposed).toBe(true);
  } finally {
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
