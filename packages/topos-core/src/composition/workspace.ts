/**
 * 组合根 · 工作区层。
 *
 * 持有**随工作区来去**的东西：清单、沙箱边界、该工作区的事件流。
 * 判据同样只有一条——**换一个工作区就得换它**。
 *
 * `scope.root` 即 `SandboxPolicy.workspaceRoot`，全局只此一份事实（design §2），
 * 且指向 `<wsid>/files` 而非 `<wsid>/`：日志、清单、技能必须在 agent 可写范围之外，
 * 否则"会话日志是唯一真相来源"这句话可以被 agent 自己改掉。
 */
import path from 'node:path';

import type { ArtifactRecord } from '../artifact/types.js';
import { createArtifactLibrary, type ArtifactLibrary } from '../library/library.js';
import type { RetentionPolicy } from '../library/retention.js';
import {
  createNodeExpertSource,
  createNodeSkillSource,
  createNodeTeamSource,
  createNodeWorkflowSource,
} from '../node/index.js';
import { createPromptSource, type PromptDirectory, type PromptSource } from '../prompt/index.js';

import {
  createBuiltinExperts,
  createBuiltinSkills,
  createBuiltinTeams,
  overlaySource,
} from './assets.js';
import type { SessionEvent } from '../session/types.js';
import type { SkillSource } from '../tools/ports.js';
import type { ExpertSource } from '../expert/types.js';
import type { WorkflowSource } from '../workflow/types.js';
import type { TeamSource } from '../team/types.js';
import {
  createWorkspaceManifest,
  createWorkspaceScope,
  readWorkspaceManifest,
  writeWorkspaceManifest,
  type WorkspaceManifest,
  type WorkspaceScope,
} from '../scope/workspace.js';
import type { EventStore } from '../store/types.js';

import { CompositionError } from './errors.js';
import { assertActive, createLifecycle } from './lifecycle.js';
import type { ProcessContext } from './process.js';
import { BUILTIN_PROMPTS_DIR } from './prompts.js';

export interface WorkspaceConfig {
  readonly userId: string;
  readonly workspaceId: string;
  /** 新建清单时的显示名，缺省退化为 id。已存在的清单不会被它覆盖。 */
  readonly name?: string | undefined;
  readonly description?: string | undefined;
  /** 清单不存在时是否创建，缺省 `true`。 */
  readonly createIfMissing?: boolean | undefined;
  /** 新建清单的时间戳来源，缺省当前时刻。 */
  readonly now?: Date | undefined;
  /**
   * 是否装上包自带的领域无关基础节（工具使用纪律、安全边界、输出语言），缺省 `true`。
   *
   * 关掉它是**整目录替换**，不是逐节覆盖：同 id 的两节会在装配时报冲突而不是
   * 后者顶掉前者（见 `prompt/section.ts` 的取舍——悄悄顶掉是最难查的提示词事故）。
   * 想改写其中一节，就关掉自带目录并提供一份完整的替代目录。
   */
  readonly builtinPrompts?: boolean | undefined;
  /**
   * 追加的提示词目录（专家节、插件贡献）。排在自带基础节之后。
   *
   * 目录**必须存在**，否则装配时抛错（端口是 fail-closed 的）——静默跳过一个
   * 配错路径的目录，最坏情况是安全约束节整节消失且毫无征兆。
   */
  readonly promptDirs?: readonly PromptDirectory[] | undefined;
  /**
   * 技能正文的来源，缺省读 `<workspace>/skills/<name>/SKILL.md`。
   *
   * 在工作区层而非进程层：技能是**工作区的资产**（与专家、插件同类）。做成进程级
   * 单例，第一个多工作区的宿主就会把别人的技能发给模型。
   */
  readonly skills?: SkillSource | undefined;
  /**
   * 专家、流程与团队的来源，缺省分别读 `<workspace>/experts`、`workflows`、`teams`。
   *
   * 与技能同一条判据：它们都是**工作区的资产**。做成进程级单例，第一个多工作区的
   * 宿主就会把别人的专家发给模型。三者必须在这一层出现，否则宿主拿不到它们——
   * `createNode*` 工厂刻意不在包的转出面上（接缝的具体化只发生在组合根）。
   */
  readonly experts?: ExpertSource | undefined;
  readonly workflows?: WorkflowSource | undefined;
  readonly teams?: TeamSource | undefined;
  /**
   * 产物保留策略，缺省 `DEFAULT_RETENTION_POLICY`。
   *
   * 在工作区层：产物数量与总大小的上限说的是**这个工作区**能攒多少，
   * 做成进程级配置就没法给不同工作区不同的额度。
   */
  readonly retention?: RetentionPolicy | undefined;
}

export interface WorkspaceContext {
  readonly level: 'workspace';
  readonly process: ProcessContext;
  readonly userId: string;
  readonly workspaceId: string;
  /** 含沙箱边界 `root` 与全套目录布局。 */
  readonly scope: WorkspaceScope;
  /**
   * 打开这一刻的清单**快照**（冻结）。
   *
   * 不做成"实时视图"：视图意味着下层缓存了上层的可变状态，而清单会被别的进程改。
   * 要拿新的就重新 open——重新读一次盘远比一个会悄悄变旧的字段便宜。
   */
  readonly manifest: WorkspaceManifest;
  /** 该工作区的会话事件流，根为 `<workspace>/sessions`。 */
  readonly events: EventStore<SessionEvent>;
  /**
   * 系统提示词来源：包自带的基础节 + 本工作区追加的目录 + 代码注册的节。
   *
   * 在工作区层而非进程层：提示词目录随工作区来去（专家、技能、插件都是工作区的资产），
   * 做成进程级单例，第一个多工作区宿主就会把别人的专家节发给模型。
   * 端口本身（读文件、监听目录）与工作区无关，因此留在进程层——这与
   * `StorageProvider`（进程）之于 `EventStore` 实例（工作区）是同一条判据。
   */
  readonly prompts: PromptSource;
  /** 技能来源：`Skill` 工具按名从这里取正文。 */
  readonly skills: SkillSource;
  /** 专家来源：子代理以什么身份去干，答案在这里。 */
  readonly experts: ExpertSource;
  /** 流程来源：`workflow_load` / `workflow_start` 读的就是它。 */
  readonly workflows: WorkflowSource;
  /** 团队来源：宿主据它决定这次会话有没有团队身份。 */
  readonly teams: TeamSource;
  /**
   * 本工作区的资料库：产物索引 + 内容寻址存储。
   *
   * 索引在工作区层（根是 `<workspace>/library`），内容在进程层（跨工作区去重）——
   * 两者的生命周期本来就不同，硬凑到一层，要么去重失效，要么工作区之间互相看得见。
   */
  readonly artifacts: ArtifactLibrary;
  readonly disposed: boolean;
  dispose(): void;
}

async function loadManifest(
  parent: ProcessContext,
  scope: WorkspaceScope,
  config: WorkspaceConfig,
): Promise<WorkspaceManifest> {
  const existing = await readWorkspaceManifest(parent.docs, scope.paths);
  if (existing !== null) {
    return existing;
  }
  if (config.createIfMissing === false) {
    throw new CompositionError(
      'WORKSPACE_NOT_FOUND',
      `工作区 ${config.workspaceId}（用户 ${config.userId}）不存在，且调用方要求不自动创建。`,
    );
  }
  const created = createWorkspaceManifest({
    id: config.workspaceId,
    name: config.name,
    description: config.description,
    now: config.now,
  });
  await writeWorkspaceManifest(parent.docs, scope.paths, created);
  return created;
}

/**
 * 组装提示词目录清单：自带基础节在前，宿主追加的在后。
 *
 * 顺序只影响读取顺序，不影响装配顺序——**定序看 frontmatter 里的 order**，
 * 文件名前缀与目录先后都只给人看（design §9）。
 */
function promptDirsOf(config: WorkspaceConfig): readonly PromptDirectory[] {
  const builtin: readonly PromptDirectory[] =
    config.builtinPrompts === false ? [] : [{ dir: BUILTIN_PROMPTS_DIR }];
  return [...builtin, ...(config.promptDirs ?? [])];
}

export async function openWorkspaceContext(
  parent: ProcessContext,
  config: WorkspaceConfig,
): Promise<WorkspaceContext> {
  assertActive(parent, `打开工作区 ${config.workspaceId}`);
  const scope = createWorkspaceScope({
    layout: parent.layout,
    userId: config.userId,
    workspaceId: config.workspaceId,
    resolver: parent.pathResolver,
  });
  const manifest = await loadManifest(parent, scope, config);
  const prompts = createPromptSource({
    fs: parent.promptFs,
    dirs: promptDirsOf(config),
    // 注入监听器才有热重载；进程层缺省不选它，于是这里天然拿到 `undefined`。
    ...(parent.promptWatcher === undefined ? {} : { watcher: parent.promptWatcher }),
  });
  // 只拆自己创建的：监听句柄是本层建的，随本层撤销；端口是进程层的，不动。
  const life = createLifecycle({ level: 'workspace', parent, teardown: prompts.dispose });

  return Object.freeze({
    level: 'workspace',
    process: parent,
    userId: config.userId,
    workspaceId: config.workspaceId,
    scope,
    manifest,
    prompts,
    /*
     * **盘上那份盖过包自带那份。**
     *
     * 不叠内置的话，一个全新的工作区里三套机制都是空的：模型手上有 `Skill`、
     * 有 `subagent_start`，清单却一条都没有，于是它只会如实回答"我做不到"。
     *
     * 显式注入时**不叠**：调用方说了算。硬塞的话每个用例都得先把内置的减掉，
     * 而"注入了一个来源"这件事本身就意味着调用方要的是一个干净的世界。
     *
     * 工作流没有内置的：流程模板与具体做什么强相关，包里预制一份等于替宿主
     * 决定它的活该怎么走。
     */
    skills:
      config.skills ??
      overlaySource(createNodeSkillSource({ dir: scope.paths.skills }), createBuiltinSkills()),
    experts:
      config.experts ??
      overlaySource(createNodeExpertSource({ dir: scope.paths.experts }), createBuiltinExperts()),
    workflows: config.workflows ?? createNodeWorkflowSource({ dir: scope.paths.workflows }),
    teams:
      config.teams ??
      overlaySource(createNodeTeamSource({ dir: scope.paths.teams }), createBuiltinTeams()),
    events: parent.storage.createEventStore(scope.paths.sessions),
    artifacts: createArtifactLibrary({
      workspaceId: config.workspaceId,
      // 与会话日志走同一个提供方：产物索引不是第二条落盘路径，只是第二条流。
      index: parent.storage.createEventStore<ArtifactRecord>(scope.paths.library),
      blobs: parent.blobs,
      ...(config.retention === undefined ? {} : { retention: config.retention }),
    }),
    get disposed(): boolean {
      return life.disposed;
    },
    dispose: life.dispose,
  });
}

/**
 * 枚举一个工作区里**盘上已有**的会话。
 *
 * 补它是因为一段实测出来的缺失：桌面宿主的会话表是纯内存的，进程一重启就空了，
 * 而 `<ws>/sessions/` 底下那些日志**从来没有任何代码去枚举过**——用户重开客户端，
 * 昨天的对话一条都不在，尽管字节全都还在盘上。
 *
 * 为什么在这一层：`EventStore` 只回答"某一条流里有什么"（`segments` / `read` 都要
 * 先给 `streamId`），它答不出"这个工作区有哪些流"。而"会话日志落在
 * `<ws>/sessions/<sid>/events-*.jsonl`"是 **AGENT_HOME 布局的知识**，
 * 与 `listWorkspaceIds` 同源，因此走同一个接缝（`DocStore.list`）。
 *
 * **只认恰好一层之下的分片**：`<sessions>/<sid>/events-00000.jsonl`。不加这条深度
 * 约束，溢出目录（`<sid>/spill/*.txt`）会凭空造出一个叫 `spill` 的"会话"，
 * 用户点开得到一个空转录——那看起来像数据丢了。
 */
export async function listSessionIds(workspace: WorkspaceContext): Promise<readonly string[]> {
  const sessionsDir = workspace.scope.paths.sessions;
  const parent = workspace.process;
  // 分片名是布局的事实，不在这里抄一份字面量：问布局要第一个分片的名字即可。
  const suffix = `/${path.basename(parent.layout.session(workspace.userId, workspace.workspaceId, 'x').eventsSegment(0))}`;
  const depth = path.relative(parent.home, sessionsDir).split(path.sep).length;

  const ids = new Set<string>();
  for (const key of await parent.docs.list(sessionsDir)) {
    if (!key.endsWith(suffix)) {
      continue;
    }
    const trailing = key.slice(0, -suffix.length).split('/').slice(depth);
    if (trailing.length === 1 && trailing[0] !== undefined) {
      ids.add(trailing[0]);
    }
  }
  return [...ids].sort();
}

/**
 * 枚举某个用户的工作区 id。
 *
 * 这是 `DocStore.list` 的第一个真实消费者：命名空间枚举在 `AGENT_HOME` 布局里
 * 早就存在，只是此前没有接口能表达它，只能绕过接缝直接 readdir。
 *
 * 只认**恰好一层之下**的清单：`<workspaces>/<wsid>/workspace.json`。
 * 不加这条深度约束，工作区文件里一个同名的 `workspace.json` 就能凭空造出
 * 一个不存在的工作区 id。
 */
export async function listWorkspaceIds(
  parent: ProcessContext,
  userId: string,
): Promise<readonly string[]> {
  assertActive(parent, `枚举用户 ${userId} 的工作区`);
  const workspacesDir = parent.layout.user(userId).workspacesDir;
  // 清单文件名是布局的事实，不在这里再抄一份字面量：随便拿一个合法 id 问布局要一次即可。
  const suffix = `/${path.basename(parent.layout.workspace(userId, userId).manifest)}`;
  const depth = path.relative(parent.home, workspacesDir).split(path.sep).length;

  const ids: string[] = [];
  for (const key of await parent.docs.list(workspacesDir)) {
    if (!key.endsWith(suffix)) {
      continue;
    }
    const trailing = key.slice(0, -suffix.length).split('/').slice(depth);
    if (trailing.length === 1) {
      ids.push(trailing.join('/'));
    }
  }
  return ids.sort();
}
