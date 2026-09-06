//! 窗口快捷键由原生进程持有，WebView 失焦或窗口隐藏时仍可唤起。
use std::sync::Mutex;
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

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
    let mut current = state.0.lock().map_err(|_| "无法读取窗口快捷键状态".to_string())?;
    if *current == next { return Ok(()); }
    // 先注册新键，失败时旧键保持有效，避免一次冲突把窗口唤起能力清空。
    // 错误直接呈现给用户，因此这里就得是产品语言——底层给的是英文技术串。
    let taken = "该组合键无法注册，可能已被其他应用占用。请选择其他组合键后重试。";
    if let Some(key) = next { app.global_shortcut().register(key).map_err(|_| taken.to_string())?; }
    if let Some(old) = *current {
        if app.global_shortcut().unregister(old).is_err() {
            if let Some(key) = next { let _ = app.global_shortcut().unregister(key); }
            return Err("原有的窗口快捷键未能释放，请重启应用后重试。".to_string());
        }
    }
    *current = next;
    Ok(())
}

fn parse_binding(binding: &str) -> Result<Option<Shortcut>, String> {
    if binding == "none" { return Ok(None); }
    let pieces: Vec<&str> = binding.split('|').collect();
    if pieces.is_empty() { return Err("快捷键不能为空".into()); }
    let mut normalized = Vec::new();
    for part in &pieces[..pieces.len() - 1] {
        normalized.push(match *part {
            "modifier" => if cfg!(target_os = "macos") { "Super" } else { "Control" },
            "alt" => "Alt",
            "shift" => "Shift",
            _ => return Err("不支持的修饰键".into()),
        });
    }
    normalized.push(pieces[pieces.len() - 1]);
    let unknown = "无法识别的按键组合，请重新录入。";
    normalized.join("+").parse::<Shortcut>().map(Some).map_err(|_| unknown.to_string())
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
    fn parse_failures_are_reported_in_product_language() {
        // 端到界面上的原因是这一串，英文技术错误不允许漏出去。
        let unknown_key = parse_binding("modifier|NotAKey").unwrap_err();
        assert!(unknown_key.contains("无法识别的按键组合"), "{unknown_key}");
        let unknown_modifier = parse_binding("invalid|KeyW").unwrap_err();
        assert!(unknown_modifier.contains("不支持的修饰键"), "{unknown_modifier}");
    }
    #[test]
    fn bindings_parse_and_clear_without_accepting_unknown_modifiers() {
        assert_eq!(parse_binding("none").unwrap(), None);
        assert!(parse_binding("alt|shift|KeyW").unwrap().is_some());
        assert!(parse_binding("modifier|KeyN").unwrap().is_some());
        assert!(parse_binding("invalid|KeyW").is_err());
    }
}
