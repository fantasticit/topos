use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::{self, Seek, Write},
    path::{Path, PathBuf},
    process::{ChildStdin, Command, Stdio},
    sync::Mutex,
};
use tempfile::{Builder, TempDir};

#[path = "package-update-platform.rs"]
mod platform;
#[path = "package-update-worker.rs"]
mod worker;

const PREFIX: &str = ".topos-update-";
const WORKER: &str = if cfg!(windows) {
    "update-worker.exe"
} else {
    "update-worker"
};
const WORKER_ARG: &str = "--apply-desktop-package";
const STAGE_ENV: &str = "TOPOS_PACKAGE_UPDATE_STAGE";
const READY_ENV: &str = "TOPOS_PACKAGE_UPDATE_CONFIRM_STARTUP";
const RESULT: &str = "update-result.txt";

// 写端只在进程真正退出时关闭。交接进程读到 EOF 后才会修改原安装。
static EXIT_PIPE: Mutex<Option<ChildStdin>> = Mutex::new(None);

#[derive(Debug, Serialize, Deserialize)]
struct InstalledApp {
    root: PathBuf,
    executable: PathBuf,
    kind: PackageKind,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
enum PackageKind {
    Portable,
    Bundle,
}

impl InstalledApp {
    fn current() -> Option<Self> {
        let executable = env::current_exe().ok()?;
        platform::installed(executable)
    }

    fn staging_parent(&self) -> &Path {
        match self.kind {
            PackageKind::Portable => &self.root,
            PackageKind::Bundle => self.root.parent().expect("应用包需要父目录"),
        }
    }

    fn supports(&self, asset: &str) -> bool {
        match self.kind {
            PackageKind::Portable => asset.ends_with("-windows-x64-portable.zip"),
            PackageKind::Bundle => asset.ends_with(".dmg"),
        }
    }
}

fn asset(state: &Value) -> &str {
    state
        .pointer("/candidate/asset/name")
        .and_then(Value::as_str)
        .unwrap_or("")
}

pub(super) fn windows_portable() -> bool {
    !cfg!(debug_assertions)
        && cfg!(windows)
        && InstalledApp::current().is_some_and(|app| app.kind == PackageKind::Portable)
}

pub(super) fn installable(state: &Value) -> bool {
    !cfg!(debug_assertions)
        && has_verified_package(state)
        && InstalledApp::current().is_some_and(|app| app.supports(asset(state)))
}

fn has_verified_package(state: &Value) -> bool {
    state["phase"] == "ready" && state["path"].is_string() && state["sha256"].is_string()
}

pub(super) struct Prepared {
    installed: InstalledApp,
    directory: TempDir,
}

pub(super) fn prepare(state: &Value, identifier: &str) -> io::Result<Prepared> {
    let installed = InstalledApp::current()
        .filter(|app| app.supports(asset(state)))
        .ok_or_else(|| io::Error::other("无法识别当前安装位置，请打开下载目录手动安装。"))?;
    let path = state["path"]
        .as_str()
        .map(Path::new)
        .filter(|path| path.is_file());
    let checksum = state["sha256"].as_str();
    let version = state["candidate"]["version"].as_str();
    let (Some(path), Some(checksum), Some(version)) = (path, checksum, version) else {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "更新文件不可用，请重新检查并下载。",
        ));
    };
    let directory = Builder::new()
        .prefix(PREFIX)
        .tempdir_in(installed.staging_parent())
        .map_err(|_| io::Error::other("安装位置不可写或空间不足，请检查权限与可用空间。"))?;
    platform::stage(
        &installed,
        path,
        checksum,
        identifier,
        version,
        &directory.path().join("payload"),
    )
    .map_err(|error| {
        if error.kind() == io::ErrorKind::InvalidData {
            error
        } else if error.kind() == io::ErrorKind::NotFound && !path.is_file() {
            io::Error::new(
                io::ErrorKind::InvalidData,
                "更新文件不可用，请重新检查并下载。",
            )
        } else {
            eprintln!("更新准备失败：{error}");
            io::Error::other("无法准备安装，请检查磁盘空间和目录权限，或打开下载目录手动安装。")
        }
    })?;
    fs::copy(&installed.executable, directory.path().join(WORKER))
        .map_err(|_| io::Error::other("无法准备重启进程，请检查安装位置权限后重试。"))?;
    Ok(Prepared {
        installed,
        directory,
    })
}

fn verify(file: &mut fs::File, expected: &str) -> io::Result<()> {
    let mut digest = Sha256::new();
    io::copy(file, &mut digest)?;
    if format!("{:x}", digest.finalize()) != expected {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "更新文件已更改，请重新检查并下载。",
        ));
    }
    file.rewind()
}

impl Prepared {
    pub(super) fn handoff(self) -> Result<(), String> {
        let message = "未能启动安装进程，请重试或打开下载目录手动安装。";
        let mut exit_pipe = EXIT_PIPE.lock().map_err(|_| message)?;
        if exit_pipe.is_some() {
            return Err("安装已在进行，请稍后重试。".into());
        }
        let job = serde_json::to_vec(&self.installed).map_err(|_| message)?;
        let mut child = Command::new(self.directory.path().join(WORKER))
            .arg(WORKER_ARG)
            .current_dir(env::temp_dir())
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| message)?;
        let mut pipe = child.stdin.take().expect("交接进程需要退出管道");
        if pipe.write_all(&job).is_err() {
            drop(pipe);
            let _ = child.wait();
            return Err(message.into());
        }
        let _ = self.directory.keep();
        *exit_pipe = Some(pipe);
        Ok(())
    }
}

pub(super) fn run_worker() -> bool {
    if env::args_os().nth(1).as_deref() != Some(WORKER_ARG.as_ref()) {
        return false;
    }
    if let Ok(exe) = env::current_exe() {
        if exe.file_name() == Some(WORKER.as_ref()) {
            worker::run(exe.parent().expect("交接程序需要父目录"));
        }
    }
    true
}

fn is_stage(path: &Path, installed: &InstalledApp) -> bool {
    path.parent() == Some(installed.staging_parent())
        && path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.starts_with(PREFIX))
}

fn stage_from_env(name: &str) -> Option<PathBuf> {
    let stage = PathBuf::from(env::var_os(name)?);
    let installed = InstalledApp::current()?;
    is_stage(&stage, &installed).then_some(stage)
}

fn ready_file(stage: &Path, pid: u32) -> PathBuf {
    stage.join(format!("startup-ready-{pid}"))
}

pub(super) fn confirm_startup() {
    let Some(stage) = stage_from_env(READY_ENV) else {
        return;
    };
    if fs::File::create(ready_file(&stage, std::process::id())).is_ok() {
        std::thread::spawn(move || worker::remove_helper(&stage));
    }
}

pub(super) fn restart_result() -> Option<String> {
    let stage = stage_from_env(STAGE_ENV)?;
    let result = fs::read_to_string(stage.join(RESULT)).ok();
    let _ = fs::remove_file(stage.join(RESULT));
    std::thread::spawn(move || worker::remove_helper(&stage));
    result
}
