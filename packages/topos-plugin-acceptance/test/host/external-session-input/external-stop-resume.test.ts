import { promptBody } from '../../fixtures/external-conversation-fixture.js';
import { mkdtemp, writeFile, rm, access } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { expect, it } from 'vitest';
import { ToposHost } from '../../fixtures/external-test-host.js';
import { engineSubmit } from '../../fixtures/external-engine-submit.js';
import { engineTurnStatuses } from '../../fixtures/external-owner.js';
import { externalWireFixture } from '../../fixtures/external-wire-fixture.js';

it('引擎会话停止后立即继续，等待旧轮次收尾再恢复，后续指令不会滞留在取消状态', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-stop-resume-'));
  const fixture = await externalWireFixture(home);
  const host = new ToposHost({
    home,
    homedir: home,
    env: { ...process.env },
    processSupervisor: fixture.supervisor(),
  });
  try {
    await host.createWorkspace('workspace', '工作空间');
    await host.createSession('external', 'workspace');
    await engineSubmit(host, 'external', 'first');
    await expect
      .poll(
        async () =>
          access(path.join(fixture.project, 'started')).then(
            () => true,
            () => false,
          ),
        { timeout: 10000 },
      )
      .toBe(true);
    host.interruptSession('external');
    await engineSubmit(host, 'external', 'continue');
    await writeFile(path.join(fixture.project, 'release'), '');
    // 停下的那一轮按中止收场，继续的那一句正常收场，不滞留在取消状态。
    await expect
      .poll(() => engineTurnStatuses(host, 'external'), { timeout: 10000 })
      .toEqual(['interrupted', 'ok']);
    const turns = await fixture.receivedTurns();
    expect(turns.map((turn) => promptBody(turn.text))).toEqual([
      // 新会话的第一句之前没有对话可补，交出去的就是这一句；续接时也只有这一句可送。
      expect.stringMatching(/^first(?:\n\n|$)/u),
      expect.stringMatching(/^continue(?:\n\n|$)/u),
    ]);
    // 继续的那一句续接原生会话，不另开一个。
    expect(turns.map((turn) => turn.threadId)).toEqual(['external-thread', 'external-thread']);
  } finally {
    await host.closePluginDataScopes();
    await host.releaseSessionLocks();
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
}, 30000);
