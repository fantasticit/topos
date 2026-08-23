/**
 * Rust invoke 白名单在测试里对照这份清单。窗口 / 对话框 / 更新器 / 换票。
 *
 * `mint_ticket` **不是领域 API**，这条纪律没有松：它换的是一张只够建一条
 * WebSocket 的一次性票据，属于壳的生命周期通道那一类。它存在的理由正是为了让
 * 长期令牌**不必**出现在页面上——那枚令牌才是通往 53 条领域 RPC 的东西。
 *
 * `pick_file` 与 `pick_path` 是同一类：**系统文件对话框**，回一条路径。技能安装
 * 本身仍然走 sidecar 的 `skill.install-dir`——壳只负责"用户挑了哪个文件"，
 * 挑完做什么它一个字都不知道。
 */
export const INVOKE_ALLOWLIST = ['pick_path', 'pick_file', 'check_update', 'mint_ticket'] as const;

export const PACKAGES = ['macos-arm64', 'macos-x64', 'windows-x64', 'linux-x64'] as const;
