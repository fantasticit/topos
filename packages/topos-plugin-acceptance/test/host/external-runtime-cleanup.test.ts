import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { ExternalManager } from '@topos/plugin-local-engines';
import { ToposHost } from '../fixtures/external-test-host.js';
import { engineSubmit } from '../fixtures/external-engine-submit.js';
import { pollExternal } from '../fixtures/external-poll.js';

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
    // 引擎认领先等运行时恢复完：恢复失败如实报给提交方，下一次提交重新恢复。
    await expect(engineSubmit(host, 'native', '第一句')).rejects.toThrow('RECOVER_FAILED');
    expect((await host.listSessions('workspace')).map((session) => session.sessionId)).toContain(
      'native',
    );
    recover.mockResolvedValue(undefined);
    await expect(engineSubmit(host, 'native', '再试一次')).resolves.not.toThrow();
    await pollExternal(() => host.sessions.get('native')?.phase).not.toBe('running');
    vi.spyOn(ExternalManager.prototype, 'dispose').mockRejectedValue(new Error('DISPOSE_FAILED'));
    await expect(host.closePluginDataScopes()).rejects.toBeInstanceOf(AggregateError);
    expect(supervisor.dispose).not.toHaveBeenCalled();
  } finally {
    host.dispose();
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
  }
});
