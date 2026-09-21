import { expect, it, vi } from 'vitest';
import {
  bindExternalSession,
  clearExternalBinding,
  readExternalBinding,
} from '@/session-binding.js';
import { managerFixture } from '@test/manager-fixture.js';

it('重复事件中的相同绑定不重复写盘，补充任务绑定只写一次', async () => {
  const { docs } = managerFixture();
  const write = vi.spyOn(docs, 'write');
  const binding = {
    engine: 'external' as const,
    userId: 'local',
    workspaceId: 'workspace',
    sessionId: 'session',
    agent: 'codex',
    project: 'project',
  };
  await bindExternalSession(docs, binding);
  await bindExternalSession(docs, { ...binding });
  expect(write).toHaveBeenCalledTimes(1);
  await bindExternalSession(docs, { ...binding, taskId: 'task' });
  await bindExternalSession(docs, { ...binding, taskId: 'task' });
  expect(write).toHaveBeenCalledTimes(2);
  await expect(bindExternalSession(docs, { ...binding, taskId: 'other' })).rejects.toThrow();
  expect(write).toHaveBeenCalledTimes(2);
});

/**
 * **解绑是一个独立的动作。** `bindExternalSession` 明令拒绝替换（换引擎、换目录都要
 * 新会话），而"取消召唤"不是换引擎——它要让这条会话回到主模型。表达不出来的后果是
 * 用户点完取消之后每一句仍旧送去那个外部进程，而界面上那枚芯片已经不在了。
 */
it('解绑之后这条会话读不到绑定，且可以重新绑到另一位身上', async () => {
  const { docs } = managerFixture();
  const scope = { userId: 'local', workspaceId: 'workspace' };
  const binding = {
    engine: 'external' as const,
    ...scope,
    sessionId: 'session',
    agent: 'codex',
    project: 'project',
  };
  await bindExternalSession(docs, binding);

  expect(await clearExternalBinding(docs, 'session', scope)).toBe(true);
  expect(await readExternalBinding(docs, 'session', scope)).toBeUndefined();
  // 本就没绑过时**不抛**，与 `DocStore.delete` 同构——「没有」是正常状态。
  expect(await clearExternalBinding(docs, 'session', scope)).toBe(false);

  await bindExternalSession(docs, { ...binding, agent: 'claude', project: 'another' });

  expect((await readExternalBinding(docs, 'session', scope))?.agent).toBe('claude');
});

/**
 * **补记任务标识的那一处不知道有行为指令这一格，而它是从零拼一份的**（`service.ts`
 * 的任务日志回调）。实测：召唤时写好的指令，在第一条任务的第一个日志事件上就被覆盖没了，
 * 现象是外部运行时在这条会话的第二个任务上不再按那份指令干活，而一个字都不报错。
 */
it('别的写入方补记任务标识时，行为指令不被冲掉', async () => {
  const { docs } = managerFixture();
  const scope = { userId: 'local', workspaceId: 'workspace' };
  const binding = {
    engine: 'external' as const,
    ...scope,
    sessionId: 'session',
    agent: 'codex',
    project: 'project',
  };
  await bindExternalSession(docs, { ...binding, instructions: '只改被点名的文件。' });

  // 这一份刻意不带 instructions——`service.ts` 那一处只知道引擎、目录与任务标识。
  await bindExternalSession(docs, { ...binding, taskId: 'task' });

  const stored = await readExternalBinding(docs, 'session', scope);
  expect(stored?.instructions).toBe('只改被点名的文件。');
  expect(stored?.taskId).toBe('task');
});
