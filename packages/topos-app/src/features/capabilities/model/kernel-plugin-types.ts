/** 一次停用的结局。**`restartRequired` 是这条路上唯一诚实的那一半**，见下。 */
export interface KernelPluginRevocation {
  /** 停用那一刻它真的装在进程里吗。 */
  readonly wasLoaded: boolean;
  /**
   * 还需要重启才彻底清除吗。
   *
   * 撤销之后模型下一轮就见不到这个包的工具与专家了，但它**已经 import 的代码在本
   * 进程里拿不出来**（ESM 模块表按 URL 缓存），它的提示词节对已经打开的工作区也
   * 不会消失。界面要靠这一条决定说哪句话——一个说着"已彻底移除"的界面，比不给
   * 这个按钮更糟。
   */
  readonly restartRequired: boolean;
}

/** 删除整个插件包的结局。 */
export type KernelPluginRemoval = KernelPluginRevocation;
