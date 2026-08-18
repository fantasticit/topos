// 从协议子路径引：那个名字住在 `protocol/paths.ts`（该模块的职责就是「两端共享的
// 落点名」），而它正是要告诉用户去配的那个东西。
import { WINDOWS_CONFINE_ENV } from '@topos/core/protocol';

/**
 * 沙箱不可用时**这台机器上该做什么**。
 *
 * core 给的那句话是事实陈述（"本主机上没有可用的沙箱后端（试过：…）"），对运维够用；
 * 但它说不出下一步，因为下一步取决于部署——而桌面宿主就是那个部署方。
 *
 * 这条为什么要紧：`sandbox-unavailable` 的失败分类是 `never-ran`，也就是**必须终止
 * 运行**（继续问模型没有意义，fail-closed 是对的）。用户看到的形态因此是"第一次
 * 用命令就整轮停了"——实测原话：「工具 bash 的调用根本没有执行，直接终止了」。
 * 那一刻他需要的不是"沙箱不可用"，是"去配哪个东西"。
 *
 * **不在这里悄悄放行。** 以不受限方式运行必须由用户显式选择完全访问模式，
 * 那是一次有代价的决定，不该由一句错误提示替他做。
 *
 * ## 归因要分得清（`topos-windows-runnable` D-W3）
 *
 * 这句话此前说「命令类工具（Bash / Grep / Glob）都跑不了」，那是**错的**：
 * 查找是一条独立接缝（`topos-sandbox` D5），压根不调 `confine`。它在 Windows 上
 * 曾经也废，但那是另一个原因（缺省去 spawn `/usr/bin/find`），而且已经修了——
 * 现在走 `WorkspaceFs`。把两件事绑在一句话里，用户会去配一个与他的症状无关的东西。
 */
export function sandboxRemedyOf(platform: string = process.platform): string {
  if (platform === 'win32') {
    return (
      `Windows 上的沙箱要一个原生受限令牌启动器，路径由 ${WINDOWS_CONFINE_ENV} 指定，` +
      '而这份安装包没有捆绑它。在配好它之前，**跑命令**这一件事做不了；' +
      '读写文件与按名字 / 按内容查找不受影响，它们不经这条接缝。' +
      '要不受限地跑命令，只能显式选择完全访问模式，而那意味着 agent 能碰工作区之外的东西。'
    );
  }
  if (platform === 'darwin') {
    return (
      'macOS 上走的是 seatbelt（sandbox-exec），系统自带。它被判定不可用通常意味着' +
      '二进制不在预期位置或被安全策略拦住了——`topos doctor` 会把探针的结论打出来。'
    );
  }
  if (platform === 'linux') {
    return (
      'Linux 上依次试 bwrap 与 Landlock。两者都不可用通常是没装 bubblewrap、' +
      '或者用户命名空间被内核策略禁掉了——`topos doctor` 会把探针的结论打出来。'
    );
  }
  return (
    `这个平台（${platform}）没有内置的沙箱后端，需要部署方自己注入一个 SandboxSeam。` +
    '在那之前命令类工具跑不了；要不受限地跑，只能显式选择完全访问模式。'
  );
}
