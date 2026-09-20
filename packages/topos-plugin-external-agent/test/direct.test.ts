import { expect, it } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { createDirectSubmitter } from '@/direct.js';
import { bindExternalSession } from '@/session-binding.js';
import { managerFixture, promptBody } from '@test/manager-fixture.js';

it('连续提交只创建一个任务，并按接收顺序恢复同一外部会话', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  await bindExternalSession(fixture.docs, {
    engine: 'external',
    userId: 'local',
    agent: 'codex',
    project: fixture.request.project,
    sessionId: 'external',
    workspaceId: 'workspace',
  });
  const submit = createDirectSubmitter(manager, async () => [fixture.request.profile]);
  const tasks = await Promise.all(
    ['第一条', '第二条'].map((text) => submit('external', 'workspace', text, async () => true)),
  );
  const completed = await manager.wait(tasks[0]!.id, 'external');
  expect(completed.status).toBe('completed');
  expect(tasks[0]!.id).toBe(tasks[1]!.id);
  expect(fixture.prompts.map((turn) => promptBody(turn.prompt))).toEqual(['第一条', '第二条']);
});

/**
 * **行为指令随任务送达**：固定引擎的那条路上，绑定里那段指令必须真的进正文。
 *
 * 少了它，一位被召唤进对话的外部 Agent 与"随便起一个 `claude -p`"没有任何区别——
 * 用户那句原话要的正是这一半：「按照给定指令运行完成任务」。
 *
 * **第二句不再重复**：那是同一条外部会话的续接（`manager.send`），指令已经在它的
 * 上下文里；每句都再拼一遍的后果是同一段话被送进去几十次，而它一个字都不会更有效。
 */
it('绑定上那段行为指令随首条任务送达，续接的那几句不再重复它', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  const instructions = '你是砚舟：只改动被点名的文件。';
  await bindExternalSession(fixture.docs, {
    engine: 'external',
    userId: 'local',
    agent: 'codex',
    project: fixture.request.project,
    sessionId: 'external',
    workspaceId: 'workspace',
    instructions,
  });
  const submit = createDirectSubmitter(manager, async () => [fixture.request.profile]);

  const tasks = await Promise.all(
    ['第一条', '第二条'].map((text) => submit('external', 'workspace', text, async () => true)),
  );
  await manager.wait(tasks[0]!.id, 'external');

  expect(fixture.prompts.map((turn) => promptBody(turn.prompt))).toEqual([
    `${instructions}\n\n第一条`,
    '第二条',
  ]);
});

/**
 * 没有指令时**一个字节都不加**。空前缀与"没有前缀"在收件那一侧是同一件事，
 * 而写一个空串会在正文头上留下两个空行——那两行会被当成上下文分隔读进去。
 */
it('绑定上没有行为指令时，正文与用户那一句逐字相同', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  await bindExternalSession(fixture.docs, {
    engine: 'external',
    userId: 'local',
    agent: 'codex',
    project: fixture.request.project,
    sessionId: 'external',
    workspaceId: 'workspace',
    instructions: '   ',
  });
  const submit = createDirectSubmitter(manager, async () => [fixture.request.profile]);

  const task = await submit('external', 'workspace', '只有这一句', async () => true);
  await manager.wait(task.id, 'external');

  expect(fixture.prompts.map((turn) => promptBody(turn.prompt))).toEqual(['只有这一句']);
});
