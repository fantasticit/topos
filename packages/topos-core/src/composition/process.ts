/**
 * 组合根 · 进程层。
 *
 * 持有**与工作区无关、活得和进程一样久**的东西：`AGENT_HOME` 布局、路径解析器、
 * 文档与对象存储、注册表。判据只有一条——**换一个工作区不需要换它**。
 * 会话日志的事件流因此不在这里（它的根随工作区变），审批通道也不在这里
 * （它随一次运行来去）。
 *
 * 本文件不 import `node:fs`：装配只是"选谁、接给谁"，真正碰盘的代码在
 * `src/store/local/` 与 `src/node/`。组合根一旦自己动手，接缝就不再是接缝。
 */
import os from 'node:os';
import path from 'node:path';

import type { SandboxBackend, SandboxSeam, SandboxTelemetrySink } from '../exec/index.js';
import type { ModelTransport } from '../model/types.js';
import {
  createNodePathResolver,
  createNodeProcessRunner,
  createNodeSandboxHost,
  createNodeWorkspaceFs,
} from '../node/index.js';
import { createPreviewSeam, type PreviewProvider, type PreviewSeam } from '../preview/index.js';
import type { PromptFileSystem, PromptWatcher } from '../prompt/index.js';
import { combineDisposers, type Disposer } from '../registry/disposer.js';
import { createRegistry, type ToposRegistry } from '../registry/index.js';
import { createAgentHomeLayout, resolveAgentHome, type AgentHomeLayout } from '../scope/home.js';
import type { SandboxHost } from '../exec/index.js';
import type { PathResolver } from '../scope/paths.js';
import { createRunIndex, type RunIndex } from '../store/run-index.js';
import type { BlobStore, DocStore } from '../store/types.js';
import type { ProcessRunner, WorkspaceFs } from '../tools/ports.js';

import { createLifecycle } from './lifecycle.js';
import {
  selectPromptFileSystem,
  selectPromptWatcher,
  type PromptFileSystemSelector,
  type PromptWatcherSelector,
} from './prompts.js';
import { selectSandbox, type SandboxSelector } from './sandbox.js';
import {
  BLOB_STORE_SEAM,
  DOC_STORE_SEAM,
  MODEL_TRANSPORT_SEAM,
  PATH_RESOLVER_SEAM,
  PREVIEW_SEAM,
  PROCESS_RUNNER_SEAM,
  PROMPT_FS_SEAM,
  SANDBOX_SEAM,
  SEARCH_RUNNER_SEAM,
  WORKSPACE_FS_SEAM,
} from './seams.js';
import { selectStorageProvider, type StorageProvider, type StorageSelector } from './storage.js';

/**
 * 对象库目录名。
 *
 * 不在 `AGENT_HOME` 布局里（design §2 的目录表没有它）：内容寻址的对象没有
 * "属于哪个会话"的位置感，硬塞进 `sessions/<sid>/` 会让同一份内容在每个会话下
 * 各存一份，去重当场失效。代价是删一个工作区不能顺手删它的对象——
 * 对象的回收要靠引用扫描，那是后续阶段的事。
 */
const BLOBS_DIRNAME = 'blobs';

export interface ProcessConfig {
  /** 显式指定 `AGENT_HOME`；缺省依次取环境变量与 `~/.topos`。 */
  readonly home?: string | undefined;
  /** 环境变量表，缺省 `process.env`。显式传入便于测试与多租户宿主。 */
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  readonly homedir?: string | undefined;
  /** 存储后端，缺省本地盘。 */
  readonly storage?: StorageSelector | undefined;
  /** 路径解析器，缺省 Node 实现。远程沙箱阶段会换成指向沙箱内部的实现。 */
  readonly pathResolver?: PathResolver | undefined;
  /** 提示词目录的读取端口，缺省 Node 实现。 */
  readonly promptFs?: PromptFileSystemSelector | undefined;
  /**
   * 提示词热重载，缺省 `'none'`（**不装监听**）。
   *
   * 生产该保持缺省：不注入监听器即缓存长期有效，提示词在整个进程生命周期内固定，
   * 重放一次运行时拿到的就是当时那份。开发期配 `'node'` 即可改 md 不重启。
   */
  readonly promptWatch?: PromptWatcherSelector | undefined;
  /**
   * 沙箱后端，缺省按平台自动组链（`'auto'`）。
   *
   * 传一个 `SandboxSeam` 即可整体换掉（远程执行、容器化后端）。**没有「关掉沙箱」
   * 这个选项**：不受限执行是调用方解析出 `danger-full-access` 后的显式分支，
   * 不是接缝的一种配置——后者会让「静默的不受限透传」变成一次配置失误的距离。
   */
  readonly sandbox?: SandboxSelector | undefined;
  /** 沙箱后端探测所依据的宿主事实，缺省取真实进程。显式传入便于测试。 */
  readonly sandboxHost?: SandboxHost | undefined;
  /**
   * 追加在平台内置候选之后的沙箱后端，顺序即优先级。
   *
   * 这是远程执行 / 容器化后端的接入点：换掉整个 `sandbox` 会连功能探针与 fail-closed
   * 一起换掉，而多数宿主只是想往链上加一个候选。
   */
  readonly sandboxBackends?: readonly SandboxBackend[] | undefined;
  /**
   * 沙箱遥测出口。
   *
   * **不接它就是观测黑洞**：所选后端、执行完整性、探针结论一个都记不下来，
   * 于是「这次为什么是 partial」「bwrap 是被谁淘汰的」在生产上无从回答。
   */
  readonly sandboxTelemetry?: SandboxTelemetrySink | undefined;
  /**
   * 产物预览的提供方，按登记顺序取用（**先声明支持的先用**）。缺省一个都不接。
   *
   * 核心不认识任何格式，连它自带的文本摘录也要由部署方显式接上——摘录会为每次
   * 发布把内容整个读一遍，那笔开销该由宿主决定要不要花。不接的结果是降级形态
   * （类型 + 名称 + 大小），**那是可用状态，不是缺陷**（design D9）。
   */
  readonly previewProviders?: readonly PreviewProvider[] | undefined;
  /** agent 可见的工作区文件访问端口，缺省 Node 实现。远程沙箱阶段会换成指向沙箱内部的实现。 */
  readonly workspaceFs?: WorkspaceFs | undefined;
  /** `Bash` 的子进程端口（**这条路径穿沙箱**），缺省 Node 实现。 */
  readonly runner?: ProcessRunner | undefined;
  /**
   * `Glob` / `Grep` 的子进程端口（**这条路径不穿沙箱**，design D5），缺省 Node 实现。
   *
   * 与 `runner` 分成两个配置项而不是共用一个：查找工具的正常非零退出（无匹配即 1）
   * 一旦被沙箱归因当成运行器失败，整次运行会以「命令从未执行」终止。两条接缝在
   * 装配点就分开，才谈得上有人能看出它们被接错了。
   */
  readonly searchRunner?: ProcessRunner | undefined;
  /**
   * 模型端点的传输层。**没有缺省**：本包不认识任何端点。
   *
   * 不注入不影响装配（沙箱同理），但 `createAgent` 会在装配处就拒绝——
   * 让一次运行跑到第一次模型调用才发现没有端点，是更贵的失败时机。
   */
  readonly transport?: ModelTransport | undefined;
  /** 复用已有的注册面（后端适配器可能已经有一份），缺省新建。 */
  readonly registry?: ToposRegistry | undefined;
}

export interface ProcessContext {
  readonly level: 'process';
  /** 已解析的 `AGENT_HOME` 绝对路径。 */
  readonly home: string;
  /**
   * 用户主目录（`~`）。**不是 `AGENT_HOME`**：新建工作空间的缺省落点是
   * `~/topos/<id>`，那是用户实际干活的地方，不能落在 `.topos` 这个隐藏目录里面。
   */
  readonly homedir: string;
  readonly layout: AgentHomeLayout;
  readonly pathResolver: PathResolver;
  readonly registry: ToposRegistry;
  readonly storage: StorageProvider;
  readonly docs: DocStore;
  readonly blobs: BlobStore;
  /**
   * 运行索引：`runId` → 这次运行落在哪个用户 / 工作区 / 会话。
   *
   * **在进程层而不是工作区层**，判据是决定性的：查询的入参只有运行标识，
   * 工作区级索引要求查询者先说出工作区——而那正是他要问的答案。
   * 它建在 `docs` 之上（根即 `AGENT_HOME`），因此与 `docs` 同一个生命周期桶：
   * 换一个工作区不需要换它。
   */
  readonly runIndex: RunIndex;
  /** 提示词目录的读取端口。装配 `PromptSource` 的是工作区层，端口本身与工作区无关。 */
  readonly promptFs: PromptFileSystem;
  /**
   * 进程级沙箱接缝。**装配成功不代表本主机能限制**——没有可用后端时
   * `confine` 会抛 `SANDBOX_UNAVAILABLE`，fail-closed 发生在调用点。
   */
  readonly sandbox: SandboxSeam;
  /**
   * 沙箱后端探测所依据的宿主事实。**它在这里，是因为不止沙箱一个人要它**：
   * 工具面的写入边界要按 `writableRootsFor` 算可写根，而那个函数要临时区
   * （`ToolContext.tempDirs`）。同一份事实两处各造一份，就会长出
   * 「`bash` 写得进 `/tmp` 而 `Write` 写不进」这种没有测试会红的不对称。
   */
  readonly sandboxHost: SandboxHost;
  /**
   * 产物预览接缝。**没有提供方是正常形态**：`preview()` 返回降级结果而不是报错，
   * 界面据「类型 + 名称 + 大小」照常呈现。
   */
  readonly preview: PreviewSeam;
  readonly workspaceFs: WorkspaceFs;
  readonly runner: ProcessRunner;
  readonly searchRunner: ProcessRunner;
  /** 未注入端点时为 `undefined`。**这不是缺省形态**，是「这个进程还跑不了模型」。 */
  readonly transport: ModelTransport | undefined;
  /** 未开启热重载时为 `undefined`——**这正是生产的缺省形态**，不是缺失。 */
  readonly promptWatcher: PromptWatcher | undefined;
  readonly disposed: boolean;
  /** 撤销本层注册的接缝。**只撤自己注册的**，外部注册表里别人的东西一概不动。 */
  dispose(): void;
}

export function createProcessContext(config: ProcessConfig = {}): ProcessContext {
  const pathResolver = config.pathResolver ?? createNodePathResolver();
  const home = resolveAgentHome({
    configured: config.home,
    env: config.env,
    homedir: config.homedir,
    resolver: pathResolver,
  });
  // 与 `resolveAgentHome` 取同一个来源：两处各解析一次迟早得到两个答案。
  const homedir = config.homedir ?? os.homedir();
  const storage = selectStorageProvider(config.storage, home);
  const registry = config.registry ?? createRegistry();
  const docs = storage.createDocStore(home);
  const blobs = storage.createBlobStore(path.join(home, BLOBS_DIRNAME));
  const promptFs = selectPromptFileSystem(config.promptFs);
  /*
   * **宿主事实在这里落地一次，两个消费者共用**：沙箱后端要它（探测 + 可写根），
   * 工具面也要它的临时区那一项（`ToolContext.tempDirs`）。各造一份的后果是
   * 「`bash` 认的临时区」与「`Write` 认的临时区」可以不是同一个，而那种不对称
   * 不会让任何一条用例变红。
   */
  const sandboxHost = config.sandboxHost ?? createNodeSandboxHost();
  const sandbox = selectSandbox({
    selector: config.sandbox,
    host: sandboxHost,
    backends: config.sandboxBackends,
    telemetry: config.sandboxTelemetry,
  });

  // 预览接缝接的是**进程级**对象库：提供方按定位符取内容，走的和产物快照同一条存储路径。
  const preview = createPreviewSeam({ providers: config.previewProviders ?? [], blobs });

  const workspaceFs = config.workspaceFs ?? createNodeWorkspaceFs();
  // 两个运行器各造一份，即便缺省实现相同：共用一个实例会让「这两条路径其实是一条」
  // 在装配点看不出来，而它们的沙箱语义刻意不同。
  const runner = config.runner ?? createNodeProcessRunner();
  const searchRunner = config.searchRunner ?? createNodeProcessRunner();
  const transport = config.transport;

  const registrations: Disposer[] = [
    registry.services.register(DOC_STORE_SEAM, docs),
    registry.services.register(BLOB_STORE_SEAM, blobs),
    registry.services.register(PATH_RESOLVER_SEAM, pathResolver),
    registry.services.register(PROMPT_FS_SEAM, promptFs),
    registry.services.register(SANDBOX_SEAM, sandbox),
    registry.services.register(PREVIEW_SEAM, preview),
    registry.services.register(WORKSPACE_FS_SEAM, workspaceFs),
    registry.services.register(PROCESS_RUNNER_SEAM, runner),
    registry.services.register(SEARCH_RUNNER_SEAM, searchRunner),
  ];
  // 没有端点就不登记：登记一个 undefined 会让 `resolve()` 从「没有这个服务」
  // 变成「有，但它是空的」，而后者只会在第一次调用时炸在更深的地方。
  if (transport !== undefined) {
    registrations.push(registry.services.register(MODEL_TRANSPORT_SEAM, transport));
  }

  const life = createLifecycle({
    level: 'process',
    teardown: combineDisposers(...registrations),
  });

  return Object.freeze({
    level: 'process',
    home,
    homedir,
    layout: createAgentHomeLayout(home),
    pathResolver,
    registry,
    storage,
    docs,
    blobs,
    // 建在 docs 之上：索引是一份具名小文档，不另开一条落盘路径（design D4）。
    runIndex: createRunIndex(docs),
    promptFs,
    sandbox,
    sandboxHost,
    preview,
    workspaceFs,
    runner,
    searchRunner,
    transport,
    promptWatcher: selectPromptWatcher(config.promptWatch),
    get disposed(): boolean {
      return life.disposed;
    },
    dispose: life.dispose,
  });
}
