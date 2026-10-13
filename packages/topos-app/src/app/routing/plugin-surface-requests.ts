/** 插件界面的工作区与会话两组请求（从 `PluginSurfaceHost.tsx` 分出，那份文件贴着行数上限）。 */
import type { SurfacePlatformRequest } from '@topos/plugin-contract';
import type { SummonRef } from '@topos/core/protocol';

export type WorkspaceSurfaceRequest = Extract<
  SurfacePlatformRequest,
  { readonly capability: `workspace.${string}` }
>;

export type ConversationSurfaceRequest = Extract<
  SurfacePlatformRequest,
  { readonly capability: `conversation.${string}` }
>;

interface RequestBridge {
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

interface RequestPlatform {
  readonly workspace?: Readonly<{ id: string; name: string }> | undefined;
  readonly workspaces?: readonly Readonly<{ id: string; name: string }>[] | undefined;
  readonly onWorkspace?: ((workspaceId: string) => void) | undefined;
  readonly conversation?: Readonly<{ sessionId: string }> | undefined;
  readonly conversations?:
    | readonly {
        readonly workspaceId: string;
        readonly sessionId: string;
        readonly title?: string | undefined;
      }[]
    | undefined;
  readonly onConversation?: ((workspaceId: string, sessionId: string) => void) | undefined;
  readonly onCreateConversation?:
    ((summon: SummonRef | undefined, prompt: string) => void) | undefined;
  readonly onReveal?: ((key: string) => boolean) | undefined;
}

export function performWorkspaceRequest(
  platform: RequestPlatform,
  request: WorkspaceSurfaceRequest,
): Promise<unknown> {
  if (request.capability === 'workspace.current') {
    return platform.workspace === undefined
      ? Promise.reject(new Error('当前没有可用的工作区。'))
      : Promise.resolve({ workspace: platform.workspace });
  }
  if (request.capability === 'workspace.list') {
    return Promise.resolve({
      currentWorkspaceId: platform.workspace?.id ?? null,
      workspaces: platform.workspaces ?? [],
    });
  }
  const workspaceId = request.input.workspaceId;
  if (
    !platform.workspaces?.some((workspace) => workspace.id === workspaceId) ||
    platform.onWorkspace === undefined
  ) {
    return Promise.reject(new Error('目标工作区不可用。'));
  }
  platform.onWorkspace(workspaceId);
  return Promise.resolve({ accepted: true });
}

export function performConversationRequest(
  bridge: RequestBridge,
  platform: RequestPlatform,
  request: ConversationSurfaceRequest,
): Promise<unknown> {
  if (request.capability === 'conversation.create') {
    if (platform.onCreateConversation === undefined) {
      return Promise.reject(new Error('创建任务当前不可用。'));
    }
    platform.onCreateConversation(request.input.summon, request.input.prompt);
    return Promise.resolve({ accepted: true });
  }
  if (request.capability === 'conversation.open') {
    const target = platform.conversations?.find(
      (conversation) =>
        conversation.workspaceId === request.input.workspaceId &&
        conversation.sessionId === request.input.sessionId,
    );
    if (target === undefined || platform.onConversation === undefined) {
      return Promise.reject(new Error('目标会话不可用。'));
    }
    platform.onConversation(target.workspaceId, target.sessionId);
    return Promise.resolve({ accepted: true });
  }
  if (request.capability === 'conversation.reveal') {
    return platform.onReveal === undefined
      ? Promise.reject(new Error('转录定位当前不可用。'))
      : Promise.resolve({ revealed: platform.onReveal(request.input.key) });
  }
  if (request.capability === 'conversation.list') {
    return Promise.resolve({
      conversations: (platform.conversations ?? []).map((one) => ({
        workspaceId: one.workspaceId,
        sessionId: one.sessionId,
        ...(one.title === undefined ? {} : { title: one.title }),
      })),
    });
  }
  if (platform.conversation === undefined) {
    return Promise.reject(new Error('当前没有可用的会话。'));
  }
  return request.capability === 'conversation.current'
    ? Promise.resolve(platform.conversation)
    : bridge.call('session.replay', { sessionId: platform.conversation.sessionId });
}
