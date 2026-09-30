import type { McpConnectorProvider } from '@topos/plugin-mcp/connectors';
/**
 * 宿主的装配入参。**从 `host.ts` 分出来**：那份文件已到有效行上限，而"用什么装起来"
 * 与"装起来之后怎么干活"本来就是两件事。
 */
import type { ModelTransport, PluginTrustPrompt, SandboxSelector } from '@topos/core';
import type { ProcessSupervisor } from '@topos/plugin-external-agent';
import type { PluginContributionRegistry } from '@topos/plugin-runtime';

/*
 * `RunDriver` 定义在 `host.ts`（它的签名里有 `ToposHost`）。**类型循环是安全的**：
 * `import type` 在编译后整条消失，运行时不存在这条边。
 */
import type { RunDriver } from './host.js';
import type { ConfiguredOfficePreviewOptions } from './office-preview.js';

export interface HostOptions {
  readonly pluginContributions?: PluginContributionRegistry;
  readonly mcpConnectors?: readonly McpConnectorProvider[];
  readonly externalSupervisor?: ProcessSupervisor;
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
   * **内核级插件的确认通道。不给就一个未授信的插件都不加载**（拒绝是默认）。
   *
   * 它刻意不是 agent 的 `ask`：那条通道要等一次运行的应答通道建起来才存在，
   * 而插件加载必须发生在造 agent 之前；更根本的是，这道闸防的正是"模型给自己
   * 装了个插件"，让被防的一方参与自己的准入流程就是把审批器交给申请人。
   *
   * **`main.ts` 注入的是 `kernel-trust.ts` 那条**：它不提问，只兑现用户刚在插件页上
   * 点过的那一次头（id + 他看过的那份摘要）。宿主起来那一刻一个客户端都没连上，
   * 没有人可问；而阻塞着等第一个客户端会把启动挂在一个可能永不发生的事件上。
   * 三条时序裁决与理由写在 `kernel-trust.ts` 的文件头。
   *
   * 账本与命令行**共用同一份**（`<home>/users/plugin-trust.json`），因此在终端里
   * 点过的头，桌面这边直接算数。
   */
  readonly pluginTrust?: PluginTrustPrompt | undefined;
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
}
