/**
 * Rust invoke 白名单在测试里对照这份清单。窗口 / 对话框 / 更新器 / 换票。
 *
 * `mint_ticket` **不是领域 API**，这条纪律没有松：它换的是一张只够建一条
 * WebSocket 的一次性票据，属于壳的生命周期通道那一类。它存在的理由正是为了让
 * 长期令牌**不必**出现在页面上——那枚令牌才是通往 53 条领域 RPC 的东西。
 */
export const INVOKE_ALLOWLIST = ['pick_path', 'check_update', 'mint_ticket'] as const;

export const PACKAGES = ['macos-arm64', 'macos-x64', 'windows-x64', 'linux-x64'] as const;
