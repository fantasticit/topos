import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { openExternalSession } from '../../fixtures/cli-external/external-session.js';

it('同名外部会话按用户与工作区隔离，不能恢复别的作用域的绑定', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-scope-'));
  const options = { homedir: home, sessionId: 'same-id', showAuthorization() {} };
  const env = { TOPOS_HOME: home, TOPOS_USER: 'user-a', TOPOS_WORKSPACE: 'workspace-a' };
  try {
    const first = await openExternalSession({ ...options, env, agent: 'codex', project: home });
    await first.close();
    for (const other of [
      { ...env, TOPOS_WORKSPACE: 'workspace-b' },
      { ...env, TOPOS_USER: 'user-b' },
    ]) {
      const attempt = openExternalSession({ ...options, env: other });
      await expect(attempt).rejects.toThrow();
      await attempt.then(
        (value) => value.close(),
        () => undefined,
      );
    }
    const separate = await openExternalSession({
      ...options,
      env: { ...env, TOPOS_USER: 'user-b' },
      agent: 'claude',
      project: home,
    });
    expect(separate.modelName).toBe('claude');
    await separate.close();
    const restored = await openExternalSession({ ...options, env });
    expect(restored.modelName).toBe('codex');
    await restored.close();
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
