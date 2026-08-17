/**
 * 进程级接缝的声明（seam 三角色里的 **Service Definition**）。
 *
 * 只声明、不实现：提供方由组合根按配置选定并注册（`process.ts`），消费者经
 * `registry.services.resolve(...)` 拿到。定义与实现分处两地，才谈得上"换实现"。
 *
 * **这里只有与工作区无关的那些**。事件流（`EventStore`）不在其列：它的根随工作区变，
 * 一个工作区一份实例，注册成进程级单例就是层级错配——第一个多工作区的宿主
 * 会读到别人的会话日志。它挂在 `WorkspaceContext.events` 上，随工作区一起来去。
 * 技能来源同理（它是工作区的资产），挂在 `WorkspaceContext.skills` 上。
 */
import type { SandboxSeam } from '../exec/index.js';
import type { ModelTransport } from '../model/types.js';
import type { PreviewSeam } from '../preview/seam.js';
import type { PromptFileSystem } from '../prompt/ports.js';
import { defineService, type ServiceDefinition } from '../registry/registry.js';
import type { PathResolver } from '../scope/paths.js';
import type { BlobStore, DocStore } from '../store/types.js';
import type { ProcessRunner, WorkspaceFs } from '../tools/ports.js';

export const DOC_STORE_SEAM: ServiceDefinition<DocStore> = defineService<DocStore>(
  'store.docs',
  '可变的具名小文档（workspace.json / profile.json 一类）',
);

export const BLOB_STORE_SEAM: ServiceDefinition<BlobStore> = defineService<BlobStore>(
  'store.blobs',
  '内容寻址的二进制对象（工具输出溢出、附件、产物）',
);

export const PATH_RESOLVER_SEAM: ServiceDefinition<PathResolver> = defineService<PathResolver>(
  'path.resolver',
  '路径真实化（realpath / readlink）——工作区边界判定的依据',
);

/**
 * 提示词目录的读取端口。
 *
 * **只有文件端口在这里，监听端口不在。** 监听（热重载）是开发期能力，缺省根本不装；
 * 把一个"可能不存在"的服务放进注册表，会让每个消费方都长出一个
 * 「有没有 watcher」的分支——而缓存是否失效本就与消费方无关，那是
 * `PromptSource` 内部的事。
 */
export const PROMPT_FS_SEAM: ServiceDefinition<PromptFileSystem> = defineService<PromptFileSystem>(
  'prompt.fs',
  '提示词目录的列举与读取（md 正文的来源）',
);

/**
 * 进程级沙箱接缝。
 *
 * 在进程层而非工作区层：后端选择是**主机事实**（这台机器有没有 Seatbelt / bwrap），
 * 换一个工作区不需要换它。工作区特有的部分是 `SandboxPolicy.workspaceRoot`，
 * 它随每次调用携带（design D4），因此接缝本身可以是进程级单例。
 */
export const SANDBOX_SEAM: ServiceDefinition<SandboxSeam> = defineService<SandboxSeam>(
  'exec.sandbox',
  '把命令行包装成在本主机上受限执行的命令行（文件效果边界）',
);

/**
 * 产物预览的调度接缝（design D9）。
 *
 * **在进程层，判据与沙箱接缝一字不差**：提供方声明的是「这个部署认识哪些格式」，
 * 那是主机事实——换一个工作区不需要换它。而它取内容用的对象库本来就是进程级的
 * （跨工作区去重正是靠这一点），挂到工作区层就得让每个工作区各造一份接缝实例，
 * 指向同一个对象库。
 *
 * 缺省**一个提供方都不接**：核心不认识任何格式，连它自带的文本摘录都要由部署方
 * 显式接上——摘录会为每次发布把内容整个读一遍，那笔开销该由宿主来决定要不要花。
 * 不接的结果是降级形态（类型 + 名称 + 大小），**那是可用状态，不是缺陷**。
 */
export const PREVIEW_SEAM: ServiceDefinition<PreviewSeam> = defineService<PreviewSeam>(
  'preview.seam',
  '产物预览的调度（挑提供方、给按需取内容的口子、规范化产出）',
);

/**
 * agent 可见的工作区文件访问。
 *
 * 与 `store.docs` / `store.blobs` 是**两个文件系统**，不能混（见 `store/types.ts`）：
 * 那两个是 AGENT_HOME 的持久化面，可以整体换成对象存储；这一个要随机读写、
 * 保留可执行位、rename 原子性，换不了。
 */
export const WORKSPACE_FS_SEAM: ServiceDefinition<WorkspaceFs> = defineService<WorkspaceFs>(
  'tools.workspaceFs',
  'agent 可见的工作区文件读写（路径已过边界判定）',
);

/**
 * **两个子进程接缝，不是一个。**
 *
 * command-tool-name: 非数据用法（下面出现的名字是接缝描述里的散文）
 *
 * `Bash` 走 `exec.runner`（先经沙箱接缝包装），`Glob` / `Grep` 走 `exec.searchRunner`
 * （不经沙箱化 shell，design D5）。共用一个定义的话，某天有人把查找也包进沙箱、
 * 或把 Bash 从沙箱里摘出来，都不会有任何一处报错。
 */
export const PROCESS_RUNNER_SEAM: ServiceDefinition<ProcessRunner> = defineService<ProcessRunner>(
  'exec.runner',
  '启动受限子进程（Bash 的执行端口，这条路径穿沙箱）',
);

export const SEARCH_RUNNER_SEAM: ServiceDefinition<ProcessRunner> = defineService<ProcessRunner>(
  'exec.searchRunner',
  '启动查找子进程（Glob / Grep 的执行端口，这条路径不穿沙箱）',
);

/**
 * 模型端点。**没有缺省实现，也不该有**：本包不认识任何端点，
 * 传输层由部署方按自己的端点实现并注入（与沙箱后端同一规矩）。
 * 没注入即装配得起来但跑不了模型——失败发生在真的要调用时，而不是装配时。
 */
export const MODEL_TRANSPORT_SEAM: ServiceDefinition<ModelTransport> =
  defineService<ModelTransport>('model.transport', '模型端点的传输层（流式优先）');
