/**
 * 宿主的装配入参。**从 `host.ts` 分出来**：那份文件已到有效行上限，而"用什么装起来"
 * 与"装起来之后怎么干活"本来就是两件事。
 */
import type {
  ExpertPackageCollection,
  ModelTransport,
  ProcessContext,
  SandboxSelector,
} from '@topos/core';
import type { DocumentRenderer } from '@topos/document-render';
import type { ProcessSupervisor } from '@topos/plugin-node-api';
import type { PluginContributionRegistry } from '@topos/plugin-runtime';

/*
 * `RunDriver` 定义在 `host.ts`（它的签名里有 `ToposHost`）。**类型循环是安全的**：
 * `import type` 在编译后整条消失，运行时不存在这条边。
 */
import type { RunDriver } from './host.js';
import type { ConfiguredOfficePreviewOptions } from './office-preview.js';

export interface HostOptions {
  readonly pluginContributions?: PluginContributionRegistry;
  readonly processSupervisor?: ProcessSupervisor;
  /** 组合根需先安装原生能力 broker 时，延后后台贡献启动。 */
  readonly deferPluginBackgroundServices?: boolean | undefined;
  readonly home: string;
  /**
   * 用户主目录（`~`）。新建工作空间的缺省落点 `~/topos/<id>` 从它算。
   *
   * **测试必须显式给**：不给就取 `os.homedir()`，用例会真的在开发者的主目录下
   * 建出目录并往里写文件。这不是假设——`@topos/core` 自己推缺省落点的那一版
   * 就是这么把十二条用例弄红的。
   */
  readonly homedir?: string | undefined;
  readonly userId?: string | undefined;
  readonly maxConcurrentRuns?: number | undefined;
  readonly maxSubprocesses?: number | undefined;
  readonly pid?: number | undefined;
  readonly driver?: RunDriver | undefined;
  /**
   * 覆盖模型传输层。**测试注入的就是它**，生产按当前模型档案现造。
   *
   * 与命令行的 `openProcess({ modelTransport })` 同规矩：不给这个口子，
   * "这次到底把哪些工具发给了模型"就只能靠一个真的端点才验得出来，
   * 而那正是最该被自动化守住的一件事。
   */
  readonly transport?: ModelTransport | undefined;
  /** 环境表。**可选能力的开关从这里读**，缺省取 `process.env`。 */
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  /**
   * 沙箱接缝。缺省按平台自动组链（core 的 `'auto'`）。
   *
   * **测试注入的就是它**：这台机器上沙箱是可用的，于是"沙箱不可用之后会怎样"
   * 那一整条路（工具当场失败 → `never-ran` → 终止运行 → 补一句该配什么）
   * 在本机根本走不到。而那条路正是 Windows 用户实测撞上的那一条。
   */
  readonly sandbox?: SandboxSelector | undefined;
  /**
   * 预制专家包从哪里收。缺省收 `@topos/experts` 随仓那一批（`host-expert-packages.ts`）。
   *
   * **测试注入的就是它**：召唤目录、头像与子代理专家清单的用例要一个非预制的包，
   * 而 `<home>/plugins/` 已不参与任何发现（design §23.2）。它是组合根自己的装配参数，
   * 与 `pluginContributions` 同类，不是接缝。
   */
  readonly expertPackages?: (() => Promise<ExpertPackageCollection>) | undefined;
  /**
   * 插件加载留痕的去处。缺省写 `stderr`；**测试注入的就是它**。
   *
   * 不走会话事件：加载发生在任何会话建立之前，那时没有日志可写。
   */
  readonly onPluginNotice?: ((line: string) => void) | undefined;
  /**
   * Office 预览转换器。不给就不注册 Office 提供方；宿主不会自行发现或启动 LibreOffice。
   * 给出的实现必须由组合根放在其受限执行边界内。
   */
  readonly officePreview?: ConfiguredOfficePreviewOptions | undefined;
  /**
   * 文档渲染器的工厂（`topos-office-render` design §四 方案 A）。给了它，宿主在进程上下文
   * 建好之后具体化**一个**渲染器：同一实例既作为 Office 预览的转换器（`officePreview` 未显式
   * 给出时），又作为平台资源交给申请了它的插件。不给就两样都没有。
   */
  readonly documentRender?: ((process: ProcessContext) => DocumentRenderer) | undefined;
}
