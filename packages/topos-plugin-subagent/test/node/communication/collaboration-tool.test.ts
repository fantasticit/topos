import { beforeEach, describe, expect, it, vi } from 'vitest';

const collaboration = vi.hoisted(() => ({
  listCollaborationParticipants: vi.fn(),
  sendAgentCollaborationMessage: vi.fn(),
}));

vi.mock('@/node/communication/collaboration.js', () => collaboration);

import { collaborationToolExtension } from '@/node/communication/collaboration-tool.js';

describe('Agent 消息工具', () => {
  beforeEach(() => {
    collaboration.listCollaborationParticipants.mockReset();
    collaboration.sendAgentCollaborationMessage.mockReset();
  });

  function tool(input?: {
    readonly sessionId?: string;
    readonly broker?: { available(sessionId: string): boolean };
  }) {
    const extension = collaborationToolExtension({
      workspace: {} as never,
      parentSessionId: 'session-1',
      broker: (input?.broker ?? { available: () => true }) as never,
    });
    return extension({
      run: {
        runId: 'run-1',
        session: { sessionId: input?.sessionId ?? 'session-1' },
      },
    } as never)[0];
  }

  it('注册单一消息入口，并拒绝未知动作', async () => {
    const extension = collaborationToolExtension({
      workspace: {} as never,
      parentSessionId: 'session-1',
      broker: {} as never,
    });
    const tools = extension({
      run: {
        runId: 'run-1',
        session: { sessionId: 'session-1' },
      },
    } as never);

    expect(tools.map((tool) => tool.name)).toEqual(['agent_message']);
    await expect(tools[0]?.execute({ action: 'unknown' }, {} as never)).resolves.toMatchObject({
      ok: false,
      code: 'invalid-input',
    });
  });

  it('列出可联系且不是当前运行的参与者', async () => {
    collaboration.listCollaborationParticipants.mockResolvedValue([
      { participant: { kind: 'subagent', id: 'active', sessionId: 'child-active' } },
      { participant: { kind: 'subagent', id: 'ended', sessionId: 'child-ended' } },
    ]);

    await expect(
      tool({
        sessionId: 'child-active',
        broker: { available: (sessionId) => sessionId !== 'child-ended' },
      })?.execute({ action: 'list' }, {} as never),
    ).resolves.toMatchObject({ ok: true, output: 'root\troot\tsession-1' });
  });

  it('没有其他活跃参与者时返回空结果', async () => {
    collaboration.listCollaborationParticipants.mockResolvedValue([]);

    await expect(
      tool({ broker: { available: () => false } })?.execute({ action: 'list' }, {} as never),
    ).resolves.toMatchObject({ ok: true });
  });

  it('校验发送参数并投递有效消息', async () => {
    const current = tool({ sessionId: 'child-1' });
    await expect(current?.execute({ action: 'send' }, {} as never)).resolves.toMatchObject({
      ok: false,
      code: 'invalid-input',
    });
    collaboration.sendAgentCollaborationMessage.mockResolvedValue({ id: 'message-1' });

    await expect(
      current?.execute(
        { action: 'send', to: 'child-2', message: '补充来源', replyTo: 'user-message-1' },
        {} as never,
      ),
    ).resolves.toMatchObject({ ok: true });
    expect(collaboration.sendAgentCollaborationMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'session-1',
        senderSessionId: 'child-1',
        targetSessionId: 'child-2',
        body: '补充来源',
        replyTo: 'user-message-1',
        runId: 'run-1',
      }),
    );
  });

  it('把投递异常转换为工具失败', async () => {
    collaboration.sendAgentCollaborationMessage.mockRejectedValue(new Error('目标已结束'));

    await expect(
      tool({ sessionId: 'child-1' })?.execute(
        { action: 'send', to: 'child-2', message: '继续' },
        {} as never,
      ),
    ).resolves.toMatchObject({ ok: false, code: 'invalid-input' });
  });
});
