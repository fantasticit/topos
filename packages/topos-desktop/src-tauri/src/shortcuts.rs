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
    apply_binding(
        &mut current,
        next,
        |key| app.global_shortcut().register(key).map_err(|_| ()),
        |key| app.global_shortcut().unregister(key).map_err(|_| ()),
    )
}

/*
 * 换绑的那几步与「谁来注册」分开，是为了让**失败路径本身**测得到：
 * `REGISTER_FAILED` 与 `RELEASE_FAILED` 从前只出现在常量比对里，谁都没走过产出它们的
 * 那条路——把 `map_err` 写回 `e.to_string()`，两侧的用例照样全绿，而用户拿到的是兜底
 * 那句。真身要 `AppHandle` 与一个真的会往系统里塞热键的插件，测不动；换成两个闭包就能。
 */
fn apply_binding(
    current: &mut Option<Shortcut>,
    next: Option<Shortcut>,
    register: impl Fn(Shortcut) -> Result<(), ()>,
    unregister: impl Fn(Shortcut) -> Result<(), ()>,
) -> Result<(), String> {
    if *current == next { return Ok(()); }
    // 先注册新键，失败时旧键保持有效，避免一次冲突把窗口唤起能力清空。
    // 回标识不回句子：面向用户的那句话在 `native-shortcuts.ts` 里按三段式成形。
    if let Some(key) = next { register(key).map_err(|_| REGISTER_FAILED.to_string())?; }
    if let Some(old) = *current {
        if unregister(old).is_err() {
            if let Some(key) = next { let _ = unregister(key); }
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
     * 标识是跨语言契约：`native-shortcuts.ts` 的映射表按这些字面量取中文句子，这边有、
     * 那边没有，用户拿到的是兜底那句「原生窗口服务没有响应」，而真实原因另有其事。
     *
     * **标识清单不手写**——从本文件源码里扫出来。手写的清单拦得住改名，拦不住新增：
     * 加一个常量、忘了往清单里补，两侧都绿，而那正是最常发生的漂移方向。扫源码没有
     * 「忘了补」这一说，任何一个新字面量都会立刻要求那边给出对应的句子。
     */
    fn codes_declared_here() -> Vec<String> {
        const SELF: &str = include_str!("shortcuts.rs");
        const PREFIX: &str = "window-shortcut/";
        let mut found: Vec<String> = Vec::new();
        for (at, _) in SELF.match_indices(PREFIX) {
            let rest = &SELF[at..];
            // 只在本行里找收尾的引号：跨行找会把一整段文本截进来，红出一条看不懂的消息。
            let line_end = rest.find('\n').unwrap_or(rest.len());
            let end = rest[..line_end].find('"').unwrap_or(line_end);
            let code = rest[..end].to_string();
            if !found.contains(&code) {
                found.push(code);
            }
        }
        found
    }

    #[test]
    fn every_code_declared_here_has_a_sentence_on_the_other_side() {
        /*
         * 读的是界面那一侧的源码。方向上桌面壳本来就装着界面（`tauri.conf.json` 的
         * `frontendDist` 指向它的产物），不是反过来。
         */
        const MAPPING: &str = include_str!("../../../topos-app/src/platform/desktop/native-shortcuts.ts");
        let codes = codes_declared_here();
        /*
         * 探的不是被测逻辑，是**夹具还活着**：跨语言那道门禁现在整个压在这次扫描上，
         * 扫描器一瞎（常量改成拼接、前缀改写），下面的循环就退化成空转，两侧全绿而契约
         * 无人守。门槛取 5 而不是 1——`PREFIX` 那个字面量本身也会被扫进来，恒非空。
         */
        assert!(codes.len() > 5, "扫出来的标识太少，扫描本身可能坏了：{codes:?}");
        for code in codes {
            assert!(
                MAPPING.contains(&code),
                "{code} 在界面那侧没有对应的句子，用户会掉到兜底句上"
            );
        }
    }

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
    fn key(binding: &str) -> Shortcut {
        parse_binding(binding).unwrap().unwrap()
    }

    #[test]
    fn failing_registration_keeps_the_old_binding_and_reports_its_own_code() {
        let mut current = Some(key("alt|shift|KeyW"));
        let error = apply_binding(&mut current, Some(key("modifier|KeyN")), |_| Err(()), |_| Ok(()))
            .unwrap_err();
        assert_eq!(error, REGISTER_FAILED);
        assert_eq!(current, Some(key("alt|shift|KeyW")));
    }

    #[test]
    fn failing_release_rolls_back_the_new_binding_and_reports_its_own_code() {
        let mut current = Some(key("alt|shift|KeyW"));
        let released = std::cell::RefCell::new(Vec::new());
        let error = apply_binding(
            &mut current,
            Some(key("modifier|KeyN")),
            |_| Ok(()),
            |shortcut| {
                released.borrow_mut().push(shortcut);
                Err(())
            },
        )
        .unwrap_err();
        assert_eq!(error, RELEASE_FAILED);
        // 旧键没释放掉，新键必须撤回，否则两个键会同时活着。
        assert_eq!(
            released.into_inner(),
            vec![key("alt|shift|KeyW"), key("modifier|KeyN")]
        );
        assert_eq!(current, Some(key("alt|shift|KeyW")));
    }

    #[test]
    fn successful_swap_registers_before_releasing_and_stores_the_new_binding() {
        let mut current = Some(key("alt|shift|KeyW"));
        let steps = std::cell::RefCell::new(Vec::new());
        apply_binding(
            &mut current,
            Some(key("modifier|KeyN")),
            |shortcut| {
                steps.borrow_mut().push(("register", shortcut));
                Ok(())
            },
            |shortcut| {
                steps.borrow_mut().push(("release", shortcut));
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(current, Some(key("modifier|KeyN")));
        assert_eq!(
            steps.into_inner(),
            vec![
                ("register", key("modifier|KeyN")),
                ("release", key("alt|shift|KeyW")),
            ]
        );
    }

    #[test]
    fn rebinding_to_the_same_shortcut_touches_nothing() {
        let mut current = Some(key("alt|shift|KeyW"));
        apply_binding(
            &mut current,
            Some(key("alt|shift|KeyW")),
            |_| panic!("不该重新注册"),
            |_| panic!("不该释放"),
        )
        .unwrap();
        assert_eq!(current, Some(key("alt|shift|KeyW")));
    }

    #[test]
    fn bindings_parse_and_clear_without_accepting_unknown_modifiers() {
        assert_eq!(parse_binding("none").unwrap(), None);
        assert!(parse_binding("alt|shift|KeyW").unwrap().is_some());
        assert!(parse_binding("modifier|KeyN").unwrap().is_some());
        assert!(parse_binding("invalid|KeyW").is_err());
    }
}
