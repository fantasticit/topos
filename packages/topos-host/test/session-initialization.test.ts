import { afterEach, describe, it, expect, vi } from 'vitest';
import { makeAgentFixture, type AgentFixture } from '@topos/core/testing';
import { openSessionLog } from '@topos/core';
import type { ToposHost } from '@/host.js';
import { createPluginAgentAccess } from '@/plugin-agent-access.js';
import { storedSessionPresentation } from '@/session-initialization.js';
import { withPluginSessionPresentation } from '@/plugin-session-presentation.js';
let fixture: AgentFixture | undefined;
afterEach(async () => fixture?.cleanup());
async function setup() {
  fixture = await makeAgentFixture({ attempts: [] });
  const f = fixture;
  const session = {
    sessionId: f.session.sessionId,
    workspaceId: f.workspace.workspaceId,
    phase: 'idle' as const,
    lastSeq: 0,
  };
  const host = {
    process: f.runtime,
    userId: f.workspace.userId,
    workspaceOf: async () => f.workspace,
    sessions: { get: () => session, setHistoryBoundary: vi.fn() },
    broadcast: vi.fn(),
  } as unknown as ToposHost;
  return { f, host, session };
}
const input = {
  presentation: { hidden: true as const, identity: { name: '本机助理' } },
  greeting: '开始协作',
};
describe('公开会话身份', () => {
  it('空会话仅写一次助手消息，隐藏归属持久化，其他来源不能改写', async () => {
    const { f, host, session } = await setup();
    const access = createPluginAgentAccess(host, '@fixture/identity');
    await Promise.all([
      access.initializeSession!(session.sessionId, session.workspaceId, input),
      access.initializeSession!(session.sessionId, session.workspaceId, input),
    ]);
    const records = await openSessionLog({
      store: f.workspace.events,
      sessionId: session.sessionId,
    }).records();
    expect(await access.sessionSummary!(session.workspaceId, session.sessionId)).toMatchObject({
      text: input.greeting,
      at: expect.any(Number),
    });
    expect(records.map((one) => one.value)).toEqual([
      expect.objectContaining({ type: 'assistant.message', text: input.greeting }),
    ]);
    expect(
      (await storedSessionPresentation(host, session.workspaceId, session.sessionId))?.presentation
        .hidden,
    ).toBe(true);
    expect((await withPluginSessionPresentation(host, session)).presentation?.identity).toEqual(
      input.presentation.identity,
    );
    await expect(
      createPluginAgentAccess(host, '@fixture/other').initializeSession!(
        session.sessionId,
        session.workspaceId,
        input,
      ),
    ).rejects.toMatchObject({ code: 'SESSION_OWNER_MISMATCH' });
  });
  it('没有贡献方时普通会话保持默认展示与空历史', async () => {
    const { f, host, session } = await setup();
    expect(createPluginAgentAccess(host)).not.toHaveProperty('initializeSession');
    expect(await withPluginSessionPresentation(host, session)).toEqual(session);
    expect(
      await openSessionLog({ store: f.workspace.events, sessionId: session.sessionId }).records(),
    ).toEqual([]);
  });
});

it('已有会话历史不会插入或覆盖开场消息', async () => {
  const { f, host, session } = await setup();
  const log = openSessionLog({ store: f.workspace.events, sessionId: session.sessionId });
  await log.append([{ type: 'user.message', text: '既有输入' }]);
  await createPluginAgentAccess(host, '@fixture/identity').initializeSession!(
    session.sessionId,
    session.workspaceId,
    input,
  );
  expect((await log.records()).map((one) => one.value.type)).toEqual(['user.message']);
});

it('仅有配置元数据的会话仍写入一次开场消息', async () => {
  const { f, host, session } = await setup();
  const log = openSessionLog({ store: f.workspace.events, sessionId: session.sessionId });
  await log.append([{ type: 'extension', namespace: '@fixture/owner', data: {} } as never]);
  const access = createPluginAgentAccess(host, '@fixture/identity');
  await access.initializeSession!(session.sessionId, session.workspaceId, input);
  await access.initializeSession!(session.sessionId, session.workspaceId, input);
  expect(
    (await log.records()).filter((one) => one.value.type === 'assistant.message'),
  ).toHaveLength(1);
});
