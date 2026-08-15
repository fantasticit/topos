/** Rust invoke 白名单在测试里对照这份清单。窗口 / 对话框 / 更新器。 */
export const INVOKE_ALLOWLIST = ['pick_path', 'check_update'] as const;

export const PACKAGES = ['macos-arm64', 'macos-x64', 'windows-x64', 'linux-x64'] as const;
