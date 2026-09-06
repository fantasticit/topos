//! 窗口快捷键由原生进程持有，WebView 失焦或窗口隐藏时仍可唤起。
use std::sync::Mutex;
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

/*
 * 失败原因回的是稳定标识而不是句子：面向用户的那句话要按三段式写（发生了什么、为什么、
 * 下一步去界面上的哪里），那是 `native-shortcuts.ts` 的职责；底层库给的 `to_string()`
 * 是英文技术串，直接端给用户既不合规也帮不上忙。
 */
pub const UNPARSABLE: &str = "window-shortcut/unparsable";
pub const UNSUPPORTED_MODIFIER: &str = "window-shortcut/unsupported-modifier";
pub const REGISTER_FAILED: &str = "window-shortcut/register-failed";
pub const RELEASE_FAILED: &str = "window-shortcut/release-failed";
pub const STATE_UNREADABLE: &str = "window-shortcut/state-unreadable";

#[derive(Default)]
pub struct WindowShortcut(Mutex<Option<Shortcut>>);

pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, _, event| {
            if event.state() == ShortcutState::Pressed {
                if let Some(window) = app.get_webview_window("main") {
                    let hide = should_hide(window.is_visible().unwrap_or(false), window.is_focused().unwrap_or(false));
                    if hide { let _ = window.hide(); }
                    else {
                        let _ = window.unminimize();
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                }
            }
        })
        .build()
}

fn should_hide(visible: bool, focused: bool) -> bool { visible && focused }

pub fn initialize(app: &AppHandle) {
    app.manage(WindowShortcut::default());
    // 注册失败不妨碍应用启动；页面初始化时重试并明确呈现错误。
}

pub fn set_binding(app: &AppHandle, binding: &str) -> Result<(), String> {
    let next = parse_binding(binding)?;
    let state = app.state::<WindowShortcut>();
    let mut current = state.0.lock().map_err(|_| STATE_UNREADABLE.to_string())?;
    if *current == next { return Ok(()); }
    // 先注册新键，失败时旧键保持有效，避免一次冲突把窗口唤起能力清空。
    // 回标识不回句子：面向用户的那句话在 `native-shortcuts.ts` 里按三段式成形。
    if let Some(key) = next { app.global_shortcut().register(key).map_err(|_| REGISTER_FAILED.to_string())?; }
    if let Some(old) = *current {
        if app.global_shortcut().unregister(old).is_err() {
            if let Some(key) = next { let _ = app.global_shortcut().unregister(key); }
            return Err(RELEASE_FAILED.to_string());
        }
    }
    *current = next;
    Ok(())
}

fn parse_binding(binding: &str) -> Result<Option<Shortcut>, String> {
    if binding == "none" { return Ok(None); }
    let pieces: Vec<&str> = binding.split('|').collect();
    let mut normalized = Vec::new();
    for part in &pieces[..pieces.len() - 1] {
        normalized.push(match *part {
            "modifier" => if cfg!(target_os = "macos") { "Super" } else { "Control" },
            "alt" => "Alt",
            "shift" => "Shift",
            _ => return Err(UNSUPPORTED_MODIFIER.into()),
        });
    }
    normalized.push(pieces[pieces.len() - 1]);
    normalized.join("+").parse::<Shortcut>().map(Some).map_err(|_| UNPARSABLE.to_string())
}

pub fn toggle_fullscreen(app: &AppHandle) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("主窗口不可用")?;
    let current = window.is_fullscreen().map_err(|e| e.to_string())?;
    window.set_fullscreen(!current).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unfocused_visible_window_is_revealed_not_hidden() {
        assert!(!should_hide(true, false));
        assert!(!should_hide(false, false));
        assert!(should_hide(true, true));
    }
    #[test]
    fn parse_failures_report_distinct_machine_codes() {
        // 守的是结构：两种失败给出互不相同的稳定标识，且都不是底层库那串英文。
        let unknown_key = parse_binding("modifier|NotAKey").unwrap_err();
        let unknown_modifier = parse_binding("invalid|KeyW").unwrap_err();
        assert_ne!(unknown_key, unknown_modifier);
        assert_eq!(unknown_key, UNPARSABLE);
        assert_eq!(unknown_modifier, UNSUPPORTED_MODIFIER);
        assert!(parse_binding("").is_err());
    }

    /*
     * 标识是跨语言契约：`native-shortcuts.ts` 的映射表按这几个字面量取中文句子，改了这边
     * 不改那边，用户拿到的是兜底那句「原生窗口服务没有响应」，而真实原因另有其事。
     *
     * 字面量在这里钉一次，那边的用例列一次——两个钉子各自独立，**改名会红在改动的那一侧**。
     * 拦得住改名与删除，拦不住新增：加一个常量、那边不加映射，两侧都绿。这条口子记在
     * `openspec/changes/topos-shortcut-settings/design.md` 里。
     */
    #[test]
    fn error_codes_are_a_stable_contract() {
        let codes = [
            UNPARSABLE,
            UNSUPPORTED_MODIFIER,
            REGISTER_FAILED,
            RELEASE_FAILED,
            STATE_UNREADABLE,
        ];
        assert_eq!(
            codes,
            [
                "window-shortcut/unparsable",
                "window-shortcut/unsupported-modifier",
                "window-shortcut/register-failed",
                "window-shortcut/release-failed",
                "window-shortcut/state-unreadable",
            ]
        );
    }
    #[test]
    fn bindings_parse_and_clear_without_accepting_unknown_modifiers() {
        assert_eq!(parse_binding("none").unwrap(), None);
        assert!(parse_binding("alt|shift|KeyW").unwrap().is_some());
        assert!(parse_binding("modifier|KeyN").unwrap().is_some());
        assert!(parse_binding("invalid|KeyW").is_err());
    }
}
