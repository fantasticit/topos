import { describe, expect, it, vi } from 'vitest';

import { handleConnectorControl, type ConnectorControlOptions } from '@/connector-control.js';
import type { AssistantProfile } from '@/assistant-store.js';

const assistant: AssistantProfile = {
  id: 'assistant',
  name: '助理',
  revision: 1,
  workspaceId: 'assistant-workspace',
  modelProfileId: 'assistant-model',
  sandboxMode: 'read-only',
  enabled: true,
  sessionId: 'assistant-session',
};

describe('连接器控制面', () => {
  it('配置通道时继承所选助理的工作区、模型与权限', async () => {
    const configure = vi.fn(async () => undefined);
    const requireWorkspace = vi.fn(async () => undefined);
    const requireModel = vi.fn(async () => undefined);
    const options = fixture({ configure, requireWorkspace, requireModel });

    await handleConnectorControl(options, 'connector.configure', {
      id: 'auth',
      draft: {
        name: '通道',
        assistantId: assistant.id,
        workspaceId: 'stale-workspace',
        sandboxMode: 'workspace-write',
        modelProfileId: 'stale-model',
        receive: true,
        send: true,
        allowedSenders: ['member', 'member'],
        allowedGroups: [],
      },
    });

    expect(requireWorkspace).toHaveBeenCalledWith(assistant.workspaceId);
    expect(requireModel).toHaveBeenCalledWith(assistant.modelProfileId);
    expect(configure).toHaveBeenCalledWith(
      'auth',
      expect.objectContaining({
        assistantId: assistant.id,
        workspaceId: assistant.workspaceId,
        modelProfileId: assistant.modelProfileId,
        sandboxMode: assistant.sandboxMode,
        allowedSenders: ['member'],
      }),
      undefined,
    );
  });

  it('未填写来源名单时提交空名单，拒绝名单内的空标识', async () => {
    const configure = vi.fn(async () => undefined);
    const options = fixture({ configure });
    const draft = { name: '通道', workspaceId: 'workspace', receive: true, send: true };

    await handleConnectorControl(options, 'connector.configure', { id: 'auth', draft });
    expect(configure).toHaveBeenCalledWith(
      'auth',
      expect.objectContaining({ allowedSenders: [], allowedGroups: [] }),
      undefined,
    );

    await expect(
      handleConnectorControl(options, 'connector.configure', {
        id: 'auth',
        draft: { ...draft, allowedSenders: [' '] },
      }),
    ).rejects.toThrow();
    for (const field of ['allowedSenders', 'allowedGroups']) {
      await expect(
        handleConnectorControl(options, 'connector.configure', {
          id: 'auth',
          draft: { ...draft, [field]: null },
        }),
      ).rejects.toThrow();
    }
    expect(configure).toHaveBeenCalledTimes(1);
  });

  it('服务停用时只允许读取，写操作给出明确错误', async () => {
    const options = fixture({ servicesEnabled: false });
    await expect(handleConnectorControl(options, 'connector.list', {})).resolves.toMatchObject({
      workspaces: ['workspace'],
    });
    await expect(
      handleConnectorControl(options, 'connector.remove', { id: 'connection', revision: 1 }),
    ).rejects.toThrow('连接器功能已停用');
  });
});

function fixture(
  overrides: {
    configure?: ConnectorControlOptions['manager']['configure'];
    requireWorkspace?: ConnectorControlOptions['requireWorkspace'];
    requireModel?: ConnectorControlOptions['requireModel'];
    servicesEnabled?: boolean;
  } = {},
): ConnectorControlOptions {
  const listing = { catalog: [], connections: [], bindings: [], deliveries: [] };
  return {
    manager: {
      list: async () => listing,
      begin: vi.fn(),
      poll: vi.fn(),
      cancel: vi.fn(),
      configure: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
      retry: vi.fn(),
      queueDelivery: vi.fn(),
      flush: vi.fn(),
      ...(overrides.configure === undefined ? {} : { configure: overrides.configure }),
    },
    assistants: { list: async () => [assistant] },
    servicesEnabled: overrides.servicesEnabled !== false,
    listWorkspaces: async () => ['workspace'],
    requireWorkspace: overrides.requireWorkspace ?? vi.fn(async () => undefined),
    requireModel: overrides.requireModel ?? vi.fn(async () => undefined),
  };
}
