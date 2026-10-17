/**
 * 产物插件**接进一次运行**的那几样：配置口袋、资料库、工具贡献、提示词目录与标志。
 *
 * ## 一个配置键，不是两个
 *
 * 交付面只有一条装配条件——"这个部署要不要交付物"。四件套（起草 / 发布 / 检索 / 取回）、
 * 约定输出目录的收录、保留策略全都跟着它走：装了就都在，不装就一样都没有。
 * 拆成几个键表达不出任何真实的部署形态，只会多出几种"装了一半"的组合，
 * 而每一种都是模型手里有工具、提示词里却没说（或反过来）的那类不响的失败。
 *
 * ## `artifactTools: boolean` 这个字段去哪了
 *
 * 它此前在 `ToolSuiteConfig` 上，缺省为**真**——那是十个提示词标志里唯一一个不按
 * `x !== undefined` 判的。当时那样是对的：三件套本来就在 core 的缺省装配里，
 * 而且宿主整体替换工具表也盖不掉它（`artifactTools(...)` 接在 `config.tools ??
 * builtinTools(...)` 之后），于是"缺省为真"与"缺省就装"逐字对应。
 *
 * **外置之后那条对应断了**：装不装由组合根说了算，缺省是**不装**。因此标志的判据
 * 换成"这次装没装本插件"，与工具贡献那一侧的条件逐字同义。缺省若仍留在真上，
 * 一台没装本插件的机器会被发一段「产出新东西时用 `artifact_draft` / `artifact_publish`」
 * 的指令，而它手上根本没有那两个工具——那比"漏一个标志导致装配当场失败"更坏，
 * 因为**它不响**。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type {
  AgentEventSink,
  RunContext,
  SectionOrigin,
  Tool,
  ToolExtension,
  WorkspaceContext,
} from '@topos/core';

import { DEFAULT_DRAFTS_DIRNAME, DEFAULT_OUTPUT_DIRNAME } from './artifact/paths.js';
import type { ArtifactRecord } from './artifact/types.js';
import { announcePublications } from './library/announce.js';
import { libraryChanges } from './library/change-feed.js';
import { createArtifactLibrary, type ArtifactLibrary } from './library/library.js';
import { artifactLibraryDirOf } from './library/paths.js';
import type { RetentionPolicy } from './library/retention.js';
import { createArtifactDraftTool } from './tools/artifact-draft.js';
import { createArtifactPublishTool } from './tools/artifact-publish.js';
import { createArtifactReadTool } from './tools/artifact-read.js';
import { createArtifactSearchTool } from './tools/artifact-search.js';
import { createCollabPageTools } from './tools/collab-page.js';
import { createCollabFileTools } from './tools/collab-file.js';

import { ARTIFACT_PLUGIN_ID } from './identity.js';

export { ARTIFACT_PLUGIN_ID };

/** 「这个部署要不要交付物」。**不给即整块不装**：没有工具、没有收录、没有那一节。 */
export const ARTIFACT_CONFIG_KEY = 'topos.artifact';

/** 产物那一节提示词的装配标志名（`62-artifacts.md` 的 `when`）。 */
export const ARTIFACT_PROMPT_FLAG = 'artifacts';

/** 收录失败的留痕码。结构化，消费者据它分流，不必匹配文案。 */
export const ARTIFACT_COLLECT_FAILED_CODE = 'topos.artifact.collect-failed';

/**
 * 撞上单轮收录上限的留痕码。
 *
 * **与「扫不动」分成两个码**：前者要用户去整理交付目录，后者要他去查磁盘与权限，
 * 两件事该做的动作不同，界面不该被迫说一句两头都不像的话。
 */
export const ARTIFACT_COLLECT_LIMITED_CODE = 'topos.artifact.collect-limited';

export interface ArtifactRuntimeConfig {
  /**
   * 资料库。不给即按标准落点自建（索引 `<ws>/library` 一条流，内容走进程级对象库）。
   *
   * 可覆盖是为了让宿主把交付面接到自家的资产系统上，与团队那边的黑板同一条理由。
   */
  readonly library?: ArtifactLibrary | undefined;
  /**
   * 保留策略，缺省 `DEFAULT_RETENTION_POLICY`。
   *
   * 它此前是 `WorkspaceConfig.retention`。仍然是**工作区级**的语义（"这个工作区能攒
   * 多少"），只是拥有它的人换了：core 不再认识"产物数量上限"这种词。
   */
  readonly retention?: RetentionPolicy | undefined;
  /**
   * 交付目录（相对工作区根），缺省 `out`。
   *
   * 它有**两个作用，别把它们混成一个**：
   *  1. `artifact_publish` 把内容落在这里——这条**始终生效**；
   *  2. 轮次结束时扫描它，其中的文件成为产物（兜底网，收模型用别的工具落进来的东西）。
   *
   * 给 `false` 只关掉第 2 条，第 1 条退回缺省目录名：关的是自动收录，不是交付本身。
   * 关掉之后交付**只认 `artifact_publish` 这一条路**，摩擦更高但噪声更低。
   */
  readonly outputDir?: string | false | undefined;
  /**
   * 草稿目录（相对工作区根），缺省 `drafts`。`artifact_draft` 落在这里。
   *
   * **没有 `false` 这一档**：它不接任何收录器，关无可关；而模型的中间文件总得有个
   * 落点，关掉只会把"自己想路径"这件事还给它。
   */
  readonly draftsDir?: string | undefined;
  /** 本次运行归属的工作项，落进产物溯源。 */
  readonly workItemId?: string | undefined;
}

/** 本包从 `AgentConfig` 上读这两样。 */
export interface ArtifactHostConfig {
  readonly extensions?: Readonly<Record<string, unknown>> | undefined;
  /** 宿主可见事件的出口。显式发布与轮次末收录**共用它**。 */
  readonly events?: AgentEventSink | undefined;
}

/** 取本次运行的交付面配置。**认不出即这个部署没有交付物这回事**。 */
export function artifactConfigOf(config: ArtifactHostConfig): ArtifactRuntimeConfig | undefined {
  return config.extensions?.[ARTIFACT_CONFIG_KEY] as ArtifactRuntimeConfig | undefined;
}

const libraries = new WeakMap<WorkspaceContext, ArtifactLibrary>();

/**
 * 这个工作区的资料库。
 *
 * **按工作区记一份是省事，不是同一性要求**——这一点与工作项存储那条恰好相反，
 * 写在这里免得下一个人以为两者同源：资料库自己不缓存任何视图（"索引是唯一真相"，
 * 每次查询都重放一遍），因此造两份行为逐字相同。记一份只是免得
 * `control.ts` / `artifact.ts` 那几条命令每问一次就新建一套对象。
 *
 * 索引在工作区层（根是 `<ws>/library`），内容在进程层（跨工作区去重）——两者的
 * 生命周期本来就不同，硬凑到一层，要么去重失效，要么工作区之间互相看得见。
 */
export function artifactLibraryFor(
  workspace: WorkspaceContext,
  config: ArtifactRuntimeConfig = {},
): ArtifactLibrary {
  if (config.library !== undefined) {
    return config.library;
  }
  const hit = libraries.get(workspace);
  if (hit !== undefined) {
    return hit;
  }
  const made = createArtifactLibrary({
    workspaceId: workspace.workspaceId,
    // 与会话日志走同一个提供方：产物索引不是第二条落盘路径，只是第二条流。
    index: workspace.process.storage.createEventStore<ArtifactRecord>(
      artifactLibraryDirOf(workspace.scope.dir),
    ),
    blobs: workspace.process.blobs,
    ...(config.retention === undefined ? {} : { retention: config.retention }),
  });
  libraries.set(workspace, made);
  return made;
}

/**
 * 发布之后告诉资料库变更源（「我的文件」界面的实时补行订它）。与事件出口无关：
 * 宿主没接事件出口时界面照样要看到新文件。
 */
function withChangeNotice(library: ArtifactLibrary, workspaceId: string): ArtifactLibrary {
  return Object.freeze({
    ...library,
    async publish(input: Parameters<ArtifactLibrary['publish']>[0]) {
      const artifact = await library.publish(input);
      libraryChanges.publish(workspaceId);
      return artifact;
    },
  });
}

/**
 * 套上宣告的资料库。**产物只有两条产生路径**——约定输出目录的轮次末收录与显式发布
 * 工具——而它们都要把结果发上协议。接线写在这一个函数里，两处共用，是为了不出现
 * "一条路发了、另一条忘了发"的形态：那种漏法在界面上表现为"有时候能看见产出、
 * 有时候看不见"，而它取决于模型这次选了哪条路。
 *
 * 宿主没接事件出口时**原样返回资料库**，不套装饰器：套上去只会为每次发布白算一遍
 * 预览，而那要把内容整个读一遍。
 *
 * **不进 `ToolExtensionContext`**：`announcePublications` 是零基线的纯装饰器
 * （只包了一层 `publish`，不持有任何状态），造两份行为逐字相同，因此正确做法是把
 * 装饰器本身交出去，而不是让 core 每次装配都替所有人算一遍它。
 */
export function announcedArtifacts(run: RunContext, config: ArtifactHostConfig): ArtifactLibrary {
  const workspace = run.session.workspace;
  const library = withChangeNotice(
    artifactLibraryFor(workspace, artifactConfigOf(config) ?? {}),
    workspace.workspaceId,
  );
  if (config.events === undefined) {
    return library;
  }
  return announcePublications({
    library,
    emit: config.events,
    // 预览接缝在进程层：接没接提供方由部署方决定，这里只管把它递过去。
    preview: workspace.process.preview,
  });
}

/**
 * 交付目录名。**`false` 说的是"别扫"，不是"没有交付目录"**——`artifact_publish`
 * 照样要有地方落，此时退回缺省名。两个含义各有各的读者，取值也因此在两处各读一次：
 * 收录器读 `outputDir === false` 决定装不装自己，本函数只回答"落在哪儿"。
 */
export function outputDirnameOf(artifacts: ArtifactRuntimeConfig): string {
  return typeof artifacts.outputDir === 'string' ? artifacts.outputDir : DEFAULT_OUTPUT_DIRNAME;
}

/**
 * 草稿目录名。
 *
 * 与 {@link outputDirnameOf} 成对**导出**，而不是让调用方各写一次
 * `artifacts.draftsDir ?? DEFAULT_DRAFTS_DIRNAME`：组合根要算「派生运行能写哪儿」时得
 * 知道这两个名字，而抄一份缺省常量过去的后果是——宿主哪天配了别的目录名，那边算出来的
 * 落点与工具真正落盘的地方对不上，于是交付工具一律回 `path-outside-workspace`，
 * 同时一个谁也不用的目录被开成可写根。**这两个名字只能有一处答案。**
 */
export function draftsDirnameOf(artifacts: ArtifactRuntimeConfig): string {
  return typeof artifacts.draftsDir === 'string' ? artifacts.draftsDir : DEFAULT_DRAFTS_DIRNAME;
}

/**
 * 产物四件套与协作页面读写工具的贡献。溯源与**落点**都在装配点填好：工具不认识会话与运行，
 * 也不认识部署的目录约定——让它自己去某处取，等于给它一条绕过上下文的路。
 *
 * **走 `toolExtensions` 而不是 `extraTools`**：`artifact_publish` 要拿这次运行的
 * `sessionId` / `runId` 当溯源，而那只有装配之后才有。
 */
export function artifactToolExtension(): ToolExtension {
  return ({ run, config }): readonly Tool[] => {
    const artifacts = artifactConfigOf(config);
    if (artifacts === undefined) {
      return [];
    }
    // 经宣告装饰器拿资料库：显式发布同样要上线，与自动收录走的是同一个发出点。
    const library = announcedArtifacts(run, config);
    const origin = { sessionId: run.session.sessionId, runId: run.runId };
    return [
      createArtifactDraftTool({ dir: draftsDirnameOf(artifacts) }),
      createArtifactPublishTool({
        library,
        origin,
        dir: outputDirnameOf(artifacts),
        ...(artifacts.workItemId === undefined ? {} : { workItemId: artifacts.workItemId }),
      }),
      createArtifactSearchTool({ library }),
      createArtifactReadTool({ library }),
      ...createCollabPageTools(
        `${run.session.workspace.process.home}\0${run.session.workspace.userId}`,
      ),
      ...createCollabFileTools(
        `${run.session.workspace.process.home}\0${run.session.workspace.userId}`,
      ),
    ];
  };
}

/**
 * 本包自带的提示词节所在目录（`62-artifacts.md`）。
 *
 * 从本模块位置回推包根：`src/` 与 `dist/` 到包根都是一级，源码跑测试与产物跑生产
 * 因此指向同一个 `prompts/`。
 */
export const ARTIFACT_PROMPTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'prompts',
);

/**
 * 直接交给 `WorkspaceConfig.promptDirs` 的那一项。
 *
 * **`origin` 必须是 `plugin`**：缺省是核心来源，而核心来源允许的区间是 [0, 99]——
 * 忘了这个字段，本包的节会被照单收下并插到安全约束节**之前**，且没有任何一处报错。
 */
export function artifactPromptDir(): { readonly dir: string; readonly origin: SectionOrigin } {
  return { dir: ARTIFACT_PROMPTS_DIR, origin: { kind: 'plugin', plugin: ARTIFACT_PLUGIN_ID } };
}

/**
 * 本包那一个提示词标志的**唯一翻译处**，与 core 的 `promptFlagsOf` 同一形态。
 *
 * 判据与 `artifactToolExtension` 里那道装配条件**逐字同义**——这不是巧合，是要求：
 * 两者一分家，就是"提示词说你有 `artifact_publish`、工具表里没有"，
 * 而模型会照着说明去调一个不存在的工具。`artifact-flag-tool-parity.test.ts`
 * 钉的正是这个双向蕴含。
 */
export function artifactPromptFlags(config: ArtifactHostConfig): Readonly<Record<string, boolean>> {
  return { [ARTIFACT_PROMPT_FLAG]: artifactConfigOf(config) !== undefined };
}

export { DEFAULT_DRAFTS_DIRNAME, DEFAULT_OUTPUT_DIRNAME };
