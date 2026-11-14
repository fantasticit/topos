/** 插件界面的工作区与会话两组请求（从 `PluginSurfaceHost.tsx` 分出，那份文件贴着行数上限）。 */
import type { SurfacePlatformRequest } from '@topos/plugin-contract';
import { EXPERT_PACKAGE_SUMMON_PROVIDER, type SummonRef } from '@topos/core/protocol';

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
  readonly onOpenConversationById?: ((workspaceId: string, sessionId: string) => void) | undefined;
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

/** 发起请求的那个插件：身份取签发会话时的界面，依赖取目录里它自己的清单。 */
export interface ConversationRequestOwner {
  readonly pluginId: string;
  readonly ownerDependencies?: readonly string[] | undefined;
}

/**
 * 插件界面带着召唤对象新建任务时，`provider` 只许是：本插件自己、本插件声明依赖的插件，
 * 或平台自己的专家包（不属于任何插件，任何 runtime 界面经 `catalog.read` 都读得到）。
 * 别家插件的召唤对象一律拒绝——否则一个界面就能替别的插件发起召唤（design §23.30）。
 */
export function summonProviderAllowed(
  owner: ConversationRequestOwner,
  summon: SummonRef | undefined,
): boolean {
  return (
    summon === undefined ||
    summon.provider === owner.pluginId ||
    summon.provider === EXPERT_PACKAGE_SUMMON_PROVIDER ||
    (owner.ownerDependencies ?? []).includes(summon.provider)
  );
}

/** `request` 由调用方按 `conversation.` 前缀分流而来；这里收窄成会话这一组。 */
export function performConversationRequest(
  bridge: RequestBridge,
  platform: RequestPlatform,
  parsed: SurfacePlatformRequest,
  owner: ConversationRequestOwner,
): Promise<unknown> {
  const request = parsed as ConversationSurfaceRequest;
  if (request.capability === 'conversation.create') {
    if (platform.onCreateConversation === undefined) {
      return Promise.reject(new Error('创建任务当前不可用。'));
    }
    if (!summonProviderAllowed(owner, request.input.summon)) {
      return Promise.reject(
        new Error(
          '无法创建任务：所选智能体不由此插件或其依赖的插件提供。请改从对应插件的页面发起。',
        ),
      );
    }
    platform.onCreateConversation(request.input.summon, request.input.prompt);
    return Promise.resolve({ accepted: true });
  }
  if (request.capability === 'conversation.open') {
    if (platform.onOpenConversationById && platform.workspace?.id === request.input.workspaceId) {
      const { workspaceId, sessionId } = request.input;
      const sessions = awaitWorkspaceSessions(bridge, workspaceId);
      return sessions.then((list) => {
        if (!list.some((session) => session.sessionId === sessionId)) {
          throw new Error('目标会话不可用。');
        }
        platform.onOpenConversationById?.(workspaceId, sessionId);
        return { accepted: true };
      });
    }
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

async function awaitWorkspaceSessions(
  bridge: RequestBridge,
  workspaceId: string,
): Promise<readonly { sessionId?: unknown }[]> {
  const result = await bridge.call('session.list', { workspaceId });
  return Array.isArray(result)
    ? result.filter((row) => typeof row === 'object' && row !== null)
    : [];
}
