/**
 * Rust invoke 白名单在测试里对照这份清单。窗口、对话框、更新器、换票与桌面系统设置。
 *
 * `mint_ticket` **不是领域 API**，这条纪律没有松：它换的是一张只够建一条
 * WebSocket 的一次性票据，属于壳的生命周期通道那一类。它存在的理由正是为了让
 * 长期令牌**不必**出现在页面上——那枚令牌才是通往 53 条领域 RPC 的东西。
 *
 * `pick_file` / `pick_upload_files` / `pick_path` 是同一类：**系统文件对话框**，
 * 回路径。落盘本身仍旧走 sidecar 的插件控制或 `workspace.upload-path`
 * ——壳只负责"用户挑了哪几份"，挑完做什么它一个字都不知道。
 *
 * 单文件与多文件选择分成两条命令，保留各自的返回形状与系统对话框语义。
 *
 * `open_external` 同样不是领域 API：它把一条 URL 交给系统的默认处理器，**壳不知道
 * 那个地址是什么、也不知道它从哪来**。它存在是因为 webview 里 `target="_blank"`
 * 无处可去（转录里的链接点了没反应）。这条命令自带一道白名单闸
 * （`lib.rs` 的 `OPENABLE_SCHEMES`，只放行 http / https / mailto），
 * 而闸在 Rust 侧——那些地址是模型写的，页面上又跑着与本应用同权限的插件 UI。
 *
 * `desktop_system_state` / `set_autostart` / `set_keep_awake` /
 * `request_notification_permission` 同样属于壳的职责：它们只接操作系统登录项、休眠与
 * 通知权限，不认识工作区、会话或外部接入。
 *
 * `open_with_default_app` 与 `open_external` 同类：把页面交来的一份文件内容写成缓存
 * 目录里的只读副本，交给系统默认应用。壳不知道那份内容从哪来；名字只取最后一段、
 * 扩展名过白名单、写入点不得逃出副本目录，三道闸都在 Rust 侧（`default-app.rs`）。
 */
export const INVOKE_ALLOWLIST = [
  'desktop_summary_ready',
  'desktop_safe_restart',
  'desktop_content_window_reveal',
  'desktop_content_window_discard',
  'desktop_content_window_target',
  'desktop_content_window_show',
  'desktop_content_window_create',
  'desktop_window_identity_read',
  'desktop_window_identity_remember',
  'desktop_dock_state',
  'desktop_dock_select',
  'desktop_native_ports',
  'desktop_focus_guard_state',
  'read_json_file',
  'save_text_file',
  'open_directory',
  'open_with_default_app',
  'open_task_window',
  'desktop_navigation_ready',
  'desktop_set_badge',
  'desktop_task_window_open',
  'desktop_task_window_title',
  'pick_path',
  'pick_file',
  'pick_upload_files',
  'check_update',
  'desktop_update',
  'host_port',
  'mint_ticket',
  'open_external',
  'desktop_system_state',
  'set_autostart',
  'set_keep_awake',
  'request_notification_permission',
  'open_notification_settings',
  'open_system_settings',
  'set_window_shortcut',
  'toggle_fullscreen',
  'native_material_status',
  'set_window_theme',
] as const;

export const PACKAGES = ['macos-arm64', 'macos-x64', 'windows-x64', 'linux-x64'] as const;
