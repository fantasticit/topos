import { expect, it } from 'vitest';
import { createConversationSubmitter, parseAgentAddress } from '@/conversation.js';
import { createExternalManager } from '@/task-manager.js';
import type { AgentProfile } from '@/ports.js';
import { managerFixture, promptBody } from '@test/manager-fixture.js';

it('思考强度改变后新任务采用新配置，不继续复用旧档案快照', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  let profile = { ...fixture.request.profile, effort: 'low' };
  let created = 0;
  const submit = createConversationSubmitter(
    manager,
    async () => [profile],
    async () => `child-${++created}`,
  );
  const request = {
    ownerSessionId: 'owner',
    workspaceId: 'workspace',
    project: fixture.request.project,
    agent: profile.id,
    text: '检查',
  };
  try {
    const first = await submit(request, async () => true);
    await manager.wait(first.id, 'owner');
    profile = { ...profile, effort: 'high' };
    const second = await submit(request, async () => true);
    await manager.wait(second.id, 'owner');
    expect(second.id).not.toBe(first.id);
    expect(fixture.prompts.map((turn) => turn.profile.effort)).toEqual(['low', 'high']);
  } finally {
    await manager.dispose();
  }
});

it('同一对话切换 Agent 后，分别持有任务并可继续原 Provider 会话', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  fixture.connect(manager.executor);
  const profiles: AgentProfile[] = [
    fixture.request.profile,
    {
      id: 'claude',
      name: 'Claude Code',
      provider: 'claude',
      command: 'claude',
      enabled: true,
    },
  ];
  let created = 0;
  const submit = createConversationSubmitter(
    manager,
    async () => profiles,
    async () => `child-${++created}`,
  );
  const command = {
    ownerSessionId: 'owner',
    workspaceId: 'workspace',
    project: fixture.request.project,
  };
  const first = await submit({ ...command, agent: 'codex', text: '首次检查' }, async () => true);
  await manager.wait(first.id, 'owner');
  const second = await submit({ ...command, agent: 'claude', text: '独立检查' }, async () => true);
  await manager.wait(second.id, 'owner');
  const resumed = await submit({ ...command, agent: 'codex', text: '继续修改' }, async () => true);
  await manager.wait(resumed.id, 'owner');
  expect(created).toBe(2);
  expect(resumed.id).toBe(first.id);
  expect(second.id).not.toBe(first.id);
  expect(first).toMatchObject({
    ownerSessionId: 'owner',
    sessionId: 'child-1',
    delivery: 'conversation',
  });
  expect(
    fixture.prompts.map((turn) => [turn.profile.id, promptBody(turn.prompt), turn.sessionId]),
  ).toEqual([
    ['codex', '首次检查', undefined],
    ['claude', '独立检查', undefined],
    ['codex', '继续修改', 'provider-session'],
  ]);
  const other = await submit(
    { ...command, ownerSessionId: 'other', agent: 'codex', text: '另一对话' },
    async () => false,
  );
  expect(other.id).not.toBe(first.id);
  expect(other.status).toBe('cancelled');
  expect(fixture.prompts).toHaveLength(3);
  await manager.dispose();
});

it('显式执行者地址保留正文边界，拒绝多对象且不把普通 @ 文本当作启动命令', () => {
  expect(parseAgentAddress('@agent{codex} 检查参数')).toEqual({ agent: 'codex', text: '检查参数' });
  expect(parseAgentAddress('@agent{claude|Claude Code}\n继续检查')).toEqual({
    agent: 'claude',
    text: '继续检查',
  });
  expect(parseAgentAddress('普通文本 @agent{codex}')).toBeUndefined();
  expect(parseAgentAddress('联系 ***@***')).toBeUndefined();
  expect(() => parseAgentAddress('@agent{codex} @agent{claude} 检查')).toThrow();
  expect(() => parseAgentAddress('@agent{codex}')).toThrow();
});
