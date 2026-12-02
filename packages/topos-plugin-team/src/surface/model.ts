import type { DefinitionReferences } from '../definition-reference.js';
import type { AgentProfile } from '../agent-profile.js';

export interface TeamDraft {
  readonly name: string;
  readonly displayName: string;
  readonly description: string;
  readonly charter: string;
  /**
   * **展示面那三栏**（`topos-agent-ia` 第 5 步）。它们决定这个小队在目录卡片与召唤
   * 选择器里怎么被读到，`TEAM.md` 的 frontmatter 早就认得这三个键。
   *
   * **可选，而且缺席就是缺席**：`TEAM.md` 那一侧空表与没写不是一回事
   * （`types.ts` 上 `quickPrompts` 的注释）。交一份空表上去，写回盘上就多出几行空的，
   * 而它们此后每一次往返都在。
   *
   *  - `displayDescription`——给人读的那一句（模型面那一句是 `description`，不动）；
   *  - `tags`——擅长领域；
   *  - `quickPrompts`——「试试这样问我」。
   */
  readonly displayDescription?: string | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly quickPrompts?: readonly string[] | undefined;
  /** 头像引用。新字节随 `saveTeam` 一并提交，由宿主写回最终引用。 */
  readonly avatar?: string | undefined;
  readonly leader: string;
  readonly members: readonly {
    readonly name: string;
    readonly expert: string;
    readonly writable?: boolean | undefined;
  }[];
}

/**
 * 一次头像上传的入参。**字节走 base64**：控制面是 JSON-RPC，塞不下裸字节
 * （与 `workspace.upload` 同一条约定）。
 *
 * 它只在表单草稿中短暂存在，随 `saveAgent` / `saveTeam` 一并提交；宿主决定对象库
 * 定位与最终配置引用，界面不推导存储路径。
 */
export interface AvatarUpload {
  readonly mediaType: string;
  readonly bytes: string;
}

export interface CollaborationService {
  readReferences?(workspaceId: string, definitionId: string): Promise<DefinitionReferences>;
  removeReference?(
    workspaceId: string,
    definitionId: string,
    referenceId: string,
    expectedRevision: number,
  ): Promise<DefinitionReferences>;
  listAgents(workspaceId: string): Promise<readonly AgentProfile[]>;
  saveAgent(workspaceId: string, profile: AgentProfile, avatar?: AvatarUpload): Promise<void>;
  removeAgent(workspaceId: string, id: string): Promise<void>;
  probeRemote(
    workspaceId: string,
    agentCardUrl: string,
    bearerTokenEnv?: string,
  ): Promise<{ readonly name: string; readonly description?: string; readonly endpoint: string }>;
  saveTeam(workspaceId: string, draft: TeamDraft, avatar?: AvatarUpload): Promise<void>;
  readTeam(workspaceId: string, name: string): Promise<TeamDraft>;
  removeTeam(workspaceId: string, name: string): Promise<void>;
}
