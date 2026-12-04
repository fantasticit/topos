use super::{
    is_stage, platform::PORTABLE_FILES, InstalledApp, PackageKind, RESULT, STAGE_ENV, WORKER,
};
use std::{
    fs, io,
    path::{Path, PathBuf},
    process::Command,
    time::{Duration, Instant},
};

struct Replacement {
    current: PathBuf,
    incoming: PathBuf,
    backup: PathBuf,
    saved: bool,
    installed: bool,
}

impl Replacement {
    fn new(current: PathBuf, incoming: PathBuf, backup: PathBuf) -> Self {
        Self {
            current,
            incoming,
            backup,
            saved: false,
            installed: false,
        }
    }

    fn save(&mut self) -> io::Result<()> {
        rename(&self.current, &self.backup)?;
        self.saved = true;
        Ok(())
    }

    fn install(&mut self) -> io::Result<()> {
        rename(&self.incoming, &self.current)?;
        self.installed = true;
        Ok(())
    }

    fn unstage(&self) -> io::Result<()> {
        if self.installed {
            rename(&self.current, &self.incoming)?;
        }
        Ok(())
    }

    fn restore(&self) -> io::Result<()> {
        if self.saved {
            rename(&self.backup, &self.current)?;
        }
        Ok(())
    }
}

fn replacements(app: &InstalledApp, stage: &Path) -> Vec<Replacement> {
    let payload = stage.join("payload");
    let backup = stage.join("backup");
    match app.kind {
        PackageKind::Bundle => vec![Replacement::new(app.root.clone(), payload, backup)],
        PackageKind::Portable => app
            .executable
            .file_name()
            .into_iter()
            .chain(PORTABLE_FILES.iter().map(std::ffi::OsStr::new))
            .map(|name| {
                Replacement::new(app.root.join(name), payload.join(name), backup.join(name))
            })
            .collect(),
    }
}

fn apply(
    app: &InstalledApp,
    stage: &Path,
    launch: impl FnOnce() -> io::Result<()>,
) -> Result<(), bool> {
    if app.kind == PackageKind::Portable && fs::create_dir(stage.join("backup")).is_err() {
        return Err(true);
    }
    let mut entries = replacements(app, stage);
    // Windows 先移走入口、最后装回入口，避免从正在替换的目录启动半套程序。
    let attempt = entries
        .iter_mut()
        .try_for_each(Replacement::save)
        .and_then(|_| entries.iter_mut().rev().try_for_each(Replacement::install))
        .and_then(|_| launch());
    if attempt.is_ok() {
        return Ok(());
    }
    let mut restored = true;
    for entry in &entries {
        restored &= entry.unstage().is_ok();
    }
    for entry in entries.iter().rev() {
        restored &= entry.restore().is_ok();
    }
    Err(restored)
}

pub(super) fn run(stage: &Path) {
    // 反序列化会读到 EOF，只有持有交接管道的旧进程完全退出后才开始替换。
    let job = serde_json::from_reader::<_, InstalledApp>(io::stdin().lock());
    let Ok(app) = job else {
        return;
    };
    if !is_stage(stage, &app)
        || !super::platform::installed(app.executable.clone())
            .is_some_and(|current| current.root == app.root && current.kind == app.kind)
    {
        report("无法确认原安装位置，请打开下载目录手动安装。");
        return;
    }
    match apply(&app, stage, || launch(&app, stage)) {
        Ok(()) => clear_payload(stage),
        Err(true) => {
            let message = "安装失败，已恢复原版本。请检查安装目录权限或关闭占用程序后重试。";
            let saved = fs::write(stage.join(RESULT), message).is_ok();
            let restarted = launch(&app, stage).is_ok();
            clear_payload(stage);
            if !restarted {
                report("安装失败，已恢复原版本。请从原位置重新打开应用。");
            } else if !saved {
                report(message);
            }
        }
        Err(false) => report(&format!(
            "应用更新未完成，原文件已保留。请从以下位置恢复备份：\n{}",
            stage.join("backup").display()
        )),
    }
}

fn launch(app: &InstalledApp, stage: &Path) -> io::Result<()> {
    Command::new(&app.executable)
        .current_dir(app.staging_parent())
        .env(STAGE_ENV, stage)
        .spawn()
        .map(|_| ())
}

fn clear_payload(stage: &Path) {
    let _ = fs::remove_dir_all(stage.join("backup"));
    let _ = fs::remove_dir_all(stage.join("payload"));
}

pub(super) fn remove_helper(stage: &Path) {
    // Windows 在交接进程结束前仍会持有该程序。只重试具体的共享冲突。
    let _ = retry_sharing(Duration::from_secs(60), || {
        fs::remove_file(stage.join(WORKER))
    });
    let _ = fs::remove_dir(stage);
}

fn rename(from: &Path, to: &Path) -> io::Result<()> {
    retry_sharing(Duration::from_secs(5), || fs::rename(from, to))
}

fn retry_sharing<T>(
    limit: Duration,
    mut operation: impl FnMut() -> io::Result<T>,
) -> io::Result<T> {
    let deadline = Instant::now() + limit;
    loop {
        match operation() {
            Err(error)
                if cfg!(windows)
                    && matches!(error.raw_os_error(), Some(5 | 32 | 33))
                    && Instant::now() < deadline =>
            {
                std::thread::sleep(Duration::from_millis(100))
            }
            result => return result,
        }
    }
}

#[cfg(windows)]
fn report(message: &str) {
    use windows::{
        core::{w, PCWSTR},
        Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK},
    };
    let utf16: Vec<_> = message.encode_utf16().chain([0]).collect();
    unsafe {
        MessageBoxW(
            None,
            PCWSTR(utf16.as_ptr()),
            w!("应用更新未完成"),
            MB_OK | MB_ICONERROR,
        );
    }
}

#[cfg(target_os = "macos")]
fn report(message: &str) {
    let _ = Command::new("/usr/bin/osascript")
        .args([
            "-e",
            "on run argv\ndisplay alert (item 1 of argv) as critical\nend run",
            "--",
            message,
        ])
        .status();
}

#[cfg(not(any(windows, target_os = "macos")))]
fn report(message: &str) {
    eprintln!("{message}");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn portable_tree(root: &Path, content: &[u8]) -> InstalledApp {
        fs::create_dir_all(root).unwrap();
        let executable = root.join("梅莉.exe");
        fs::write(&executable, content).unwrap();
        fs::write(root.join(PORTABLE_FILES[0]), content).unwrap();
        fs::create_dir(root.join(PORTABLE_FILES[1])).unwrap();
        fs::write(root.join(PORTABLE_FILES[1]).join("host"), content).unwrap();
        fs::create_dir(root.join(PORTABLE_FILES[2])).unwrap();
        fs::write(root.join(PORTABLE_FILES[3]), content).unwrap();
        InstalledApp {
            root: root.to_owned(),
            executable,
            kind: PackageKind::Portable,
        }
    }

    #[test]
    fn 免安装目录只替换程序文件并从原路径启动() {
        let root = tempfile::tempdir().unwrap();
        let app = portable_tree(&root.path().join("应用目录"), b"old");
        fs::write(app.root.join("用户文件"), b"keep").unwrap();
        fs::write(app.root.join("sidecar/旧文件"), b"remove").unwrap();
        let stage = app.root.join(".topos-update-test");
        portable_tree(&stage.join("payload"), b"new");
        apply(&app, &stage, || {
            assert_eq!(fs::read(&app.executable)?, b"new");
            assert_eq!(fs::read(app.root.join("sidecar/host"))?, b"new");
            assert!(!app.root.join("sidecar/旧文件").exists());
            assert_eq!(fs::read(app.root.join("用户文件"))?, b"keep");
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn macos替换原应用包且重启失败后自动回滚() {
        let root = tempfile::tempdir().unwrap();
        let bundle = root.path().join("改过名的应用.app");
        let relative_exe = Path::new("Contents/MacOS/topos-desktop");
        let executable = bundle.join(relative_exe);
        let stage = root.path().join(".topos-update-test");
        let staged_exe = stage.join("payload").join(relative_exe);
        for (exe, content) in [(&executable, b"old"), (&staged_exe, b"new")] {
            fs::create_dir_all(exe.parent().unwrap()).unwrap();
            fs::write(exe, content).unwrap();
        }
        let app = InstalledApp {
            root: bundle,
            executable,
            kind: PackageKind::Bundle,
        };
        assert_eq!(
            apply(&app, &stage, || {
                assert_eq!(fs::read(&app.executable)?, b"new");
                Err(io::Error::other("模拟进程启动失败"))
            }),
            Err(true)
        );
        assert_eq!(fs::read(&app.executable).unwrap(), b"old");
        assert_eq!(fs::read(staged_exe).unwrap(), b"new");
    }

    #[test]
    fn 替换中途失败会还原已经更新的文件() {
        let root = tempfile::tempdir().unwrap();
        let app = portable_tree(&root.path().join("安装位置"), b"old");
        let stage = app.root.join(".topos-update-test");
        portable_tree(&stage.join("payload"), b"new");
        fs::remove_file(stage.join("payload/topos-host.exe")).unwrap();
        assert_eq!(
            apply(&app, &stage, || panic!("文件未全部替换，不应重启")),
            Err(true)
        );
        assert_eq!(fs::read(&app.executable).unwrap(), b"old");
        assert_eq!(fs::read(app.root.join("topos-host.exe")).unwrap(), b"old");
    }
}
