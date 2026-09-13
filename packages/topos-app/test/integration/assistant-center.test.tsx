import { connectorDefinitions } from '@/../test/connector-fixtures.js';
import { ChannelAssistants } from '@/features/connectors/ui/ChannelAssistants.js';
import { AssistantChannels } from '@/features/connectors/ui/AssistantChannels.js';
import { ConnectorSetup } from '@/features/connectors/ui/ConnectorSetup.js';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AssistantCenter } from '@/features/connectors/ui/AssistantCenter.js';
import { ExternalConnectorCenter } from '@/features/connectors/ui/ExternalConnectorCenter.js';
import { assistantChannelPort } from '@/features/connectors/model/assistant-channel-port.js';
import type { ConnectorPort } from '@/features/connectors/model/connector-port.js';
import type { AssistantProfile } from '@/features/connectors/model/assistant-types.js';
import { AppSettings } from '@/app/composition/AppSettings.js';
import { openAssistantHandlerOf } from '@/app/composition/settings-panel.js';
import {
  initialState,
  reduceApp,
  type AppAction,
  type AppState,
} from '@/app/composition/app-state.js';

afterEach(cleanup);

const profile: AssistantProfile = {
  id: 'a',
  name: '助理',
  revision: 1,
  workspaceId: 'w',
  sessionId: 'assistant-a',
  sandboxMode: 'read-only',
  enabled: true,
};
function portOf(): ConnectorPort {
  return {
    load: vi.fn().mockResolvedValue({
      catalog: [],
      connections: [],
      bindings: [],
      deliveries: [],
      workspaces: [],
    }),
    begin: vi.fn(),
    poll: vi.fn(),
    cancel: vi.fn(),
    configure: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    testSend: vi.fn(),
    retry: vi.fn(),
    assistants: {
      load: vi
        .fn()
        .mockResolvedValue({ assistants: [profile], workspaces: [{ id: 'w', name: '工作区' }] }),
      save: vi.fn().mockResolvedValue(profile),
      open: vi.fn().mockResolvedValue(profile),
      remove: vi.fn(),
    },
  };
}

it('设置打开时助理是第一项，并直接展示助理管理', async () => {
  const port = portOf();
  render(
    <AppSettings scheme="light" dispatch={vi.fn()} assistants={port} onOpenAssistant={vi.fn()} />,
  );

  const panes = [...document.querySelectorAll('[data-settings-pane]')];
  expect(panes[0]?.getAttribute('data-settings-pane')).toBe('assistants');
  expect(panes[0]?.getAttribute('data-active')).toBe('true');
  expect(await screen.findByRole('button', { name: '打开对话' })).not.toBeNull();
});

it('宿主暂时只回空对象时助理设置保持空态，不拖垮整个设置', async () => {
  const port = portOf();
  vi.mocked(port.assistants!.load).mockResolvedValue({} as never);
  render(<AssistantCenter port={port} onOpen={vi.fn()} />);

  await waitFor(() => expect(document.querySelector('.ant-empty')).not.toBeNull());
});

it('从设置打开助理时一次完成工作区、权限、会话与浮层切换', () => {
  let state: AppState = { ...initialState(), overlay: 'settings' };
  const actions: AppAction[] = [];
  const onWorkspace = vi.fn();
  const dispatch = (action: AppAction) => {
    actions.push(action);
    state = reduceApp(state, action);
  };

  openAssistantHandlerOf(dispatch, onWorkspace)(profile);

  expect(onWorkspace).toHaveBeenCalledWith('w');
  expect(actions.map((action) => action.type)).toEqual([
    'workspace',
    'sandbox',
    'select-session',
    'close-settings',
  ]);
  expect(state).toMatchObject({
    workspaceId: 'w',
    sandboxMode: 'read-only',
    currentSessionId: 'assistant-a',
    route: 'transcript',
    overlay: 'none',
  });
});

it('助理入口打开持久会话，设置保存沿用版本和权限', async () => {
  const port = portOf();
  const open = vi.fn();
  render(<AssistantCenter port={port} onOpen={open} />);
  fireEvent.click(await screen.findByRole('button', { name: '打开对话' }));
  await waitFor(() => expect(open).toHaveBeenCalledWith(profile));
  fireEvent.click(screen.getByRole('button', { name: /^设\s*置$/ }));
  fireEvent.change(await screen.findByLabelText('名称'), { target: { value: '新名称' } });
  fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }));
  await waitFor(() =>
    expect(port.assistants?.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'a',
        revision: 1,
        sandboxMode: 'read-only',
        name: '新名称',
      }),
    ),
  );
});
it('通道列表按助理隔离，配置不能扩大助理权限', async () => {
  const port = portOf();
  vi.mocked(port.load).mockResolvedValue({
    catalog: [],
    workspaces: [{ id: 'w', name: 'w' }],
    connections: [
      { id: 'one', assistantId: 'a' },
      { id: 'two', assistantId: 'b' },
    ] as never,
    bindings: [{ connectionId: 'one' }, { connectionId: 'two' }] as never,
    deliveries: [{ connectionId: 'one' }, { connectionId: 'two' }] as never,
  });
  const scoped = assistantChannelPort(port, profile);
  const listing = await scoped.load();
  expect(listing.connections.map((one) => one.id)).toEqual(['one']);
  expect(listing.bindings).toHaveLength(1);
  expect(listing.deliveries).toHaveLength(1);
  await scoped.configure('auth', {
    name: '通道',
    workspaceId: 'other',
    sandboxMode: 'workspace-write',
    receive: true,
    send: true,
    allowedSenders: ['member'],
    allowedGroups: [],
  });
  expect(port.configure).toHaveBeenCalledWith(
    'auth',
    expect.objectContaining({
      assistantId: 'a',
      workspaceId: 'w',
      sandboxMode: 'read-only',
    }),
    undefined,
  );
});

it('飞书连接器入口直接启动用户授权，不写入应用凭据', async () => {
  const connectConnector = vi
    .fn()
    .mockResolvedValue({ id: 'attempt', phase: 'installing' as const });
  const port = {
    connectConnector,
    connectorStatus: vi.fn().mockResolvedValue({ id: 'attempt', phase: 'installing' as const }),
    cancelConnector: vi.fn().mockResolvedValue(null),
    configureManaged: vi.fn(),
    listConnectors: vi.fn().mockResolvedValue(connectorDefinitions),
    load: vi.fn().mockResolvedValue({ version: 1, servers: [] }),
    upsert: vi.fn(),
    remove: vi.fn(),
    setEnabled: vi.fn(),
    test: vi.fn(),
    activate: vi.fn(),
    import: vi.fn(),
  };
  render(<ExternalConnectorCenter port={port} />);
  fireEvent.click(await screen.findByRole('button', { name: '连接 飞书连接器' }));
  await waitFor(() => expect(connectConnector).toHaveBeenCalledOnce());
  expect(port.configureManaged).not.toHaveBeenCalled();
});

it.each(['weixin', 'feishu'])(
  '助理远程通道 %s 直接扫码，保存继承助理归属与权限',
  async (provider) => {
    const port = portOf();
    vi.mocked(port.load).mockResolvedValue({
      catalog: [
        {
          id: provider,
          name: provider,
          description: '远程任务',
          auth: 'qr',
          capabilities: {
            receiveTasks: true,
            reply: true,
            sendProactive: 'supported',
            groups: false,
          },
        },
      ],
      connections: [],
      bindings: [],
      deliveries: [],
      workspaces: [{ id: 'w', name: '工作区' }],
    });
    vi.mocked(port.begin).mockResolvedValue({
      id: 'qr-auth',
      provider,
      status: 'confirmed',
      account: 'owner',
      expiresAt: Date.now() + 600000,
    });
    vi.mocked(port.configure).mockResolvedValue({});
    const view = render(<AssistantCenter port={port} onOpen={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: '远程通道' }));
    fireEvent.click(await screen.findByRole('button', { name: /^连\s*接$/ }));
    await waitFor(() => expect(port.begin).toHaveBeenCalledWith(provider, {}, undefined));
    expect(port.configure).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: '保存连接' }));
    await waitFor(() =>
      expect(port.configure).toHaveBeenCalledWith(
        'qr-auth',
        expect.objectContaining({
          assistantId: 'a',
          workspaceId: 'w',
          sandboxMode: 'read-only',
          allowedSenders: ['owner'],
        }),
        undefined,
      ),
    );
    view.unmount();
  },
);

it('扫码重绑保留群白名单，成员仍固定为确认扫码者', async () => {
  const port = portOf();
  const connection = {
    id: 'c',
    provider: 'feishu',
    name: '飞书通道',
    revision: 2,
    workspaceId: 'w',
    sandboxMode: 'read-only' as const,
    receive: true,
    send: true,
    allowedSenders: ['owner'],
    allowedGroups: ['group'],
    health: 'ready' as const,
  };
  const definition = {
    id: 'feishu',
    name: '飞书',
    description: '扫码',
    auth: 'qr' as const,
    capabilities: {
      receiveTasks: true,
      reply: true,
      groups: true,
      sendProactive: 'supported' as const,
    },
  };
  vi.mocked(port.begin).mockResolvedValue({
    id: 'auth',
    provider: 'feishu',
    status: 'confirmed',
    account: 'owner',
    expiresAt: Date.now() + 600000,
  });
  vi.mocked(port.configure).mockResolvedValue({});
  render(
    <ConnectorSetup
      definition={definition}
      connection={connection}
      port={port}
      workspaces={[{ id: 'w', name: '工作区' }]}
      onClose={vi.fn()}
      onSaved={vi.fn()}
    />,
  );
  await screen.findByLabelText('允许的群 ID');
  fireEvent.click(screen.getByRole('button', { name: '保存连接' }));
  await waitFor(() =>
    expect(port.configure).toHaveBeenCalledWith(
      'auth',
      expect.objectContaining({ allowedGroups: ['group'], allowedSenders: ['owner'] }),
      2,
    ),
  );
});
it('助理通道仍可进入投递管理，恢复暂停的历史结果', async () => {
  const port = portOf();
  vi.mocked(port.retry).mockResolvedValue({});
  vi.mocked(port.load).mockResolvedValue({
    catalog: [],
    workspaces: [{ id: 'w', name: '工作区' }],
    bindings: [],
    connections: [
      {
        id: 'c',
        provider: 'feishu',
        name: '飞书通道',
        revision: 1,
        workspaceId: 'w',
        receive: true,
        send: true,
        sandboxMode: 'read-only',
        allowedSenders: ['owner'],
        allowedGroups: [],
        health: 'ready',
      },
    ],
    deliveries: [
      {
        id: 'd',
        connectionId: 'c',
        bindingId: 'b',
        state: 'paused',
        text: '结果',
        acceptedParts: 0,
        attempts: 0,
        nextAttemptAt: 0,
        createdAt: Date.now(),
      },
    ],
  });
  render(<AssistantChannels port={port} />);
  fireEvent.click(await screen.findByRole('button', { name: '投递记录与高级设置' }));
  fireEvent.click(await screen.findByRole('button', { name: /飞书通道/ }));
  fireEvent.click(await screen.findByRole('button', { name: /^重\s*试$/ }));
  await waitFor(() => expect(port.retry).toHaveBeenCalledWith('d', undefined));
});

it('已有工作区可从空页面创建助理并直接进入通道配置', async () => {
  const port = portOf();
  vi.mocked(port.assistants!.load).mockResolvedValue({
    assistants: [],
    workspaces: [{ id: 'w', name: '工作区' }],
  });
  render(<AssistantCenter port={port} onOpen={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '设置微信 / 飞书助理' }));
  fireEvent.change(await screen.findByLabelText('名称'), { target: { value: '远程助理' } });
  fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }));
  await waitFor(() =>
    expect(port.assistants?.save).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: 'w', name: '远程助理', sandboxMode: 'read-only' }),
    ),
  );
  await waitFor(() => expect(port.load).toHaveBeenCalled());
  expect(port.begin).not.toHaveBeenCalled();
});

function channelPort(connected = false) {
  const port = portOf();
  port.assistants!.local = vi.fn();
  vi.mocked(port.cancel).mockResolvedValue({});
  const definition = {
    id: 'weixin',
    name: '微信',
    description: '接收任务',
    auth: 'qr' as const,
    capabilities: {
      receiveTasks: true,
      reply: true,
      groups: false,
      sendProactive: 'supported' as const,
    },
  };
  const connection = {
    id: 'one',
    assistantId: profile.id,
    provider: 'weixin',
    name: '微信助理',
    revision: 1,
    workspaceId: 'w',
    sandboxMode: 'read-only' as const,
    receive: true,
    send: true,
    allowedSenders: ['owner'],
    allowedGroups: [],
    health: 'ready' as const,
  };
  vi.mocked(port.load).mockResolvedValue({
    catalog: [definition],
    connections: connected ? [connection] : [],
    workspaces: [{ id: 'w', name: '工作区' }],
    bindings: [],
    deliveries: [],
  });
  vi.mocked(port.begin).mockResolvedValue({
    id: 'auth',
    provider: 'weixin',
    status: 'waiting',
    expiresAt: Date.now() + 600000,
  });
  return port;
}
it('未绑定直接展示通道，点击连接启动授权且不创建独立助理', async () => {
  const port = channelPort();
  render(
    <ChannelAssistants port={port} entering sessionId="" onOpen={vi.fn()} onWorkspaces={vi.fn()} />,
  );
  fireEvent.click(await screen.findByRole('button', { name: /^连\s*接$/ }));
  await waitFor(() => expect(port.begin).toHaveBeenCalledWith('weixin', {}, undefined));
  expect(port.assistants!.local).not.toHaveBeenCalled();
  expect(port.assistants!.save).not.toHaveBeenCalled();
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
});
it('已绑定通道打开固定对话，设置直接管理通道；重新绑定替换弹窗', async () => {
  const port = channelPort(true);
  const onOpen = vi.fn();
  const view = render(
    <ChannelAssistants port={port} entering sessionId="" onOpen={onOpen} onWorkspaces={vi.fn()} />,
  );
  fireEvent.click(await screen.findByRole('button', { name: '打开对话' }));
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith(profile));
  view.rerender(
    <ChannelAssistants
      port={port}
      entering={false}
      sessionId={profile.sessionId}
      onOpen={onOpen}
      onWorkspaces={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: '助理设置' }));
  fireEvent.click(await screen.findByRole('switch', { name: '接收任务' }));
  await waitFor(() =>
    expect(port.update).toHaveBeenCalledWith(expect.objectContaining({ id: 'one' }), false, true),
  );
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '重新授权与配置' }));
  await waitFor(() => expect(port.begin).toHaveBeenCalledWith('weixin', {}, 'one'));
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
});

it('通道重绑保留归属，设置可恢复旧停用状态并保存实际权限', async () => {
  const port = channelPort(true);
  vi.mocked(port.assistants!.load).mockResolvedValue({
    assistants: [{ ...profile, enabled: false }],
    workspaces: [{ id: 'w', name: '工作区' }],
  });
  vi.mocked(port.begin).mockResolvedValue({
    id: 'auth',
    provider: 'weixin',
    status: 'confirmed',
    account: 'owner',
    expiresAt: Date.now() + 600000,
  });
  render(
    <ChannelAssistants port={port} entering sessionId="" onOpen={vi.fn()} onWorkspaces={vi.fn()} />,
  );
  fireEvent.click(await screen.findByRole('button', { name: /^设\s*置$/ }));
  fireEvent.click(screen.getByText('任务工作区与权限'));
  fireEvent.click(await screen.findByRole('switch', { name: '启用通道任务' }));
  fireEvent.click(screen.getByRole('button', { name: '保存任务设置' }));
  await waitFor(() =>
    expect(port.assistants!.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: profile.id, revision: profile.revision, enabled: true }),
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: '重新授权与配置' }));
  fireEvent.click(await screen.findByRole('button', { name: '保存连接' }));
  await waitFor(() =>
    expect(port.configure).toHaveBeenCalledWith(
      'auth',
      expect.objectContaining({
        assistantId: profile.id,
        workspaceId: profile.workspaceId,
        sandboxMode: profile.sandboxMode,
      }),
      1,
    ),
  );
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
});
