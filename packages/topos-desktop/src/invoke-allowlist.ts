/**
 * Rust invoke 白名单在测试里对照这份清单。窗口、对话框、更新器、换票与桌面系统设置。
 *
 * `mint_ticket` **不是领域 API**，这条纪律没有松：它换的是一张只够建一条
 * WebSocket 的一次性票据，属于壳的生命周期通道那一类。它存在的理由正是为了让
 * 长期令牌**不必**出现在页面上——那枚令牌才是通往 53 条领域 RPC 的东西。
 *
 * `pick_file` / `pick_upload_files` / `pick_path` 是同一类：**系统文件对话框**，
 * 回路径。落盘本身仍旧走 sidecar（`skill.install-dir` / `workspace.upload-path`）
 * ——壳只负责"用户挑了哪几份"，挑完做什么它一个字都不知道。
 *
 * 挑压缩包与挑附件分成两条命令，是因为**过滤器属于命令自己**：前者只列技能压缩包
 * 的那几个后缀，而附件可以是任何东西——拿前者去挑一张 PNG，用户会打开一个什么都
 * 选不中的对话框。让页面把过滤器传下来，等于让渲染层决定原生对话框长什么样。
 *
 * `open_external` 同样不是领域 API：它把一条 URL 交给系统的默认处理器，**壳不知道
 * 那个地址是什么、也不知道它从哪来**。它存在是因为 webview 里 `target="_blank"`
 * 无处可去（转录里的链接点了没反应）。这条命令自带一道白名单闸
 * （`lib.rs` 的 `OPENABLE_SCHEMES`，只放行 http / https / mailto），
 * 而闸在 Rust 侧——那些地址是模型写的，页面上又跑着与本应用同权限的插件 UI。
 *
 * `desktop_system_state` / `set_autostart` / `set_keep_awake` / `set_background_enabled` /
 * `request_notification_permission` 同样属于壳的职责：它们只接操作系统登录项、休眠与
 * 通知权限，不认识工作区、会话或连接器。
 */
export const INVOKE_ALLOWLIST = [
  'pick_path',
  'pick_file',
  'pick_upload_files',
  'check_update',
  'host_port',
  'mint_ticket',
  'open_external',
  'desktop_system_state',
  'set_autostart',
  'set_background_enabled',
  'set_desktop_pet_independent',
  'set_keep_awake',
  'request_notification_permission',
  'set_window_shortcut',
  'toggle_fullscreen',
  'set_desktop_pet_visible',
  'desktop_pet_visibility_state',
  'set_desktop_pet_scale',
  'desktop_pet_geometry',
  'set_desktop_pet_position',
  'desktop_pet_cursor',
  'set_desktop_pet_hit_region',
  'set_desktop_pet_input_busy',
  'show_main_window',
] as const;

export const PACKAGES = ['macos-arm64', 'macos-x64', 'windows-x64', 'linux-x64'] as const;
