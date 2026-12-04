use super::InstalledApp;
#[cfg(any(windows, target_os = "macos"))]
use super::{verify, PackageKind};
#[cfg(windows)]
use std::io::Read;
use std::{
    fs, io,
    path::{Path, PathBuf},
};

#[cfg(windows)]
pub(super) fn installed(executable: PathBuf) -> Option<InstalledApp> {
    let root = executable.parent()?.to_path_buf();
    if !cfg!(target_arch = "x86_64")
        || portable_version(&root).is_none()
        || !portable_complete(&root, executable.file_name()?)
    {
        return None;
    }
    Some(InstalledApp {
        root,
        executable,
        kind: PackageKind::Portable,
    })
}

#[cfg(target_os = "macos")]
pub(super) fn installed(executable: PathBuf) -> Option<InstalledApp> {
    let binaries = executable.parent()?;
    let contents = binaries.parent()?;
    let root = contents.parent()?;
    if binaries.file_name()? != "MacOS"
        || contents.file_name()? != "Contents"
        || root.extension()? != "app"
        || !contents.join("Info.plist").is_file()
    {
        return None;
    }
    Some(InstalledApp {
        root: root.to_path_buf(),
        executable,
        kind: PackageKind::Bundle,
    })
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(super) fn installed(_: PathBuf) -> Option<InstalledApp> {
    None
}

pub(super) const PORTABLE_FILES: [&str; 4] = [
    "topos-host.exe",
    "sidecar",
    "plugin-catalog",
    "使用说明.txt",
];

#[cfg(windows)]
fn portable_version(root: &Path) -> Option<String> {
    use std::io::{BufRead, BufReader};
    let instructions = fs::File::open(root.join(PORTABLE_FILES[3])).ok()?;
    let mut title = String::new();
    BufReader::new(instructions.take(1024))
        .read_line(&mut title)
        .ok()?;
    let (_, version) = title
        .trim_end()
        .strip_suffix(" Windows x64 免安装版")?
        .rsplit_once(' ')?;
    Some(version.to_owned())
}

#[cfg(windows)]
fn portable_complete(root: &Path, executable: &std::ffi::OsStr) -> bool {
    root.join(executable).is_file()
        && root.join(PORTABLE_FILES[0]).is_file()
        && root
            .join(PORTABLE_FILES[1])
            .join("bin/topos-host.mjs")
            .is_file()
        && root
            .join(PORTABLE_FILES[2])
            .join("plugin-catalog.json")
            .is_file()
}

#[cfg(windows)]
pub(super) fn stage(
    app: &InstalledApp,
    archive: &Path,
    checksum: &str,
    _: &str,
    version: &str,
    payload: &Path,
) -> io::Result<()> {
    use std::os::windows::fs::OpenOptionsExt;
    // 哈希校验和解压共用读句柄，期间拒绝打开写入或删除。
    let mut archive = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(archive)?;
    verify(&mut archive, checksum)?;
    fs::create_dir(payload)?;
    let executable = app.executable.file_name().expect("应用需要文件名");
    extract_portable(archive, payload, executable)?;
    if !portable_complete(payload, executable) {
        return Err(invalid("免安装包缺少运行文件，请重新下载。"));
    }
    if portable_version(payload).as_deref() != Some(version) {
        return Err(invalid("免安装包的版本与此更新不匹配。"));
    }
    Ok(())
}

#[cfg(windows)]
fn extract_portable(
    archive: fs::File,
    payload: &Path,
    executable: &std::ffi::OsStr,
) -> io::Result<()> {
    use std::path::Component;
    let invalid_entry = || invalid("免安装包的目录结构无效，请重新下载。");
    let mut zip = zip::ZipArchive::new(archive)?;
    let mut wrapper = None;
    let mut size = 0u64;
    // 规范的绝对路径同时支持发行包中的长路径。
    let payload = payload.canonicalize()?;
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index)?;
        let path = entry.enclosed_name().ok_or_else(invalid_entry)?;
        if entry.is_symlink()
            || !path.components().all(|part| match part {
                Component::Normal(name) => valid_windows_name(name),
                _ => false,
            })
        {
            return Err(invalid_entry());
        }
        let mut parts = path.components();
        let root = parts.next().ok_or_else(invalid_entry)?.as_os_str();
        if wrapper
            .get_or_insert_with(|| root.to_os_string())
            .as_os_str()
            != root
        {
            return Err(invalid_entry());
        }
        let Some(member) = parts.next() else {
            if !entry.is_dir() {
                return Err(invalid_entry());
            }
            continue;
        };
        let member = member.as_os_str();
        if member != executable && !PORTABLE_FILES.iter().any(|name| member == *name) {
            return Err(invalid_entry());
        }
        let path = payload.join(path.components().skip(1).collect::<PathBuf>());
        if entry.is_dir() {
            fs::create_dir_all(path)?;
        } else if entry.is_file() {
            fs::create_dir_all(path.parent().expect("解压文件需要父目录"))?;
            let mut output = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(path)?;
            let expected = entry.size();
            size = size.saturating_add(expected);
            if size > 16 * 1024u64.pow(3)
                || io::copy(&mut (&mut entry).take(expected + 1), &mut output)? != expected
            {
                return Err(invalid("免安装包的解压大小无效，请重新下载。"));
            }
        } else {
            return Err(invalid_entry());
        }
    }
    Ok(())
}

#[cfg(windows)]
fn valid_windows_name(name: &std::ffi::OsStr) -> bool {
    name.to_str().is_some_and(|name| {
        !name.ends_with(['.', ' '])
            && !name.contains(|c: char| c.is_control() || r#"\/:*?"<>|"#.contains(c))
    })
}

#[cfg(target_os = "macos")]
pub(super) fn stage(
    app: &InstalledApp,
    archive: &Path,
    checksum: &str,
    identifier: &str,
    version: &str,
    payload: &Path,
) -> io::Result<()> {
    use std::process::Command;
    // 挂载工具按路径读取，先固定一份私有副本，再验证具体挂载的字节。
    let parent = payload.parent().expect("应用包暂存目录需要父目录");
    let image = parent.join("download.dmg");
    fs::copy(archive, &image)?;
    verify(&mut fs::File::open(&image)?, checksum)?;
    let mount = tempfile::tempdir()?;
    run(
        Command::new("/usr/bin/hdiutil")
            .args([
                "attach",
                "-readonly",
                "-nobrowse",
                "-noautoopen",
                "-mountpoint",
            ])
            .arg(mount.path())
            .arg(&image),
        "无法挂载磁盘映像，请重新下载。",
    )?;
    let prepared = copy_bundle(app, mount.path(), identifier, version, payload);
    if let Err(error) = run(
        Command::new("/usr/bin/hdiutil")
            .args(["detach"])
            .arg(mount.path()),
        "无法卸载更新映像，请在访达中推出映像后重试。",
    ) {
        // 系统仍持有挂载点时保留它，避免暂存清理遍历已挂载的映像。
        let _ = mount.keep();
        return Err(error);
    }
    fs::remove_file(image)?;
    prepared
}

#[cfg(target_os = "macos")]
fn copy_bundle(
    app: &InstalledApp,
    mount: &Path,
    identifier: &str,
    version: &str,
    payload: &Path,
) -> io::Result<()> {
    use std::process::Command;
    let mut bundles = Vec::new();
    for entry in fs::read_dir(mount)? {
        let entry = entry?;
        let path = entry.path();
        if entry.file_type()?.is_dir()
            && path.extension().is_some_and(|suffix| suffix == "app")
            && matches_bundle_release(&path, identifier, version)
        {
            bundles.push(path);
        }
    }
    let [bundle] = bundles.as_slice() else {
        return Err(invalid("磁盘映像中的应用标识或版本与此更新不匹配。"));
    };
    let binary = app
        .executable
        .strip_prefix(&app.root)
        .expect("程序位于应用包内");
    if !bundle.join(binary).is_file() {
        return Err(invalid("磁盘映像缺少适用的应用程序。"));
    }
    run(
        Command::new("/usr/bin/ditto").arg(bundle).arg(payload),
        "无法复制应用，请检查安装磁盘空间和权限。",
    )?;
    Ok(())
}

#[cfg(target_os = "macos")]
fn matches_bundle_release(bundle: &Path, identifier: &str, version: &str) -> bool {
    plist_value(bundle, "CFBundleIdentifier").as_deref() == Some(identifier)
        && plist_value(bundle, "CFBundleShortVersionString").as_deref() == Some(version)
}

#[cfg(target_os = "macos")]
fn plist_value(bundle: &Path, key: &str) -> Option<String> {
    let output = std::process::Command::new("/usr/bin/plutil")
        .args(["-extract", key, "raw", "-o", "-"])
        .arg(bundle.join("Contents/Info.plist"))
        .output()
        .ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).trim().to_owned())
}

#[cfg(target_os = "macos")]
fn run(command: &mut std::process::Command, message: &'static str) -> io::Result<()> {
    if command.output()?.status.success() {
        Ok(())
    } else {
        Err(io::Error::other(message))
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub(super) fn stage(
    _: &InstalledApp,
    _: &Path,
    _: &str,
    _: &str,
    _: &str,
    _: &Path,
) -> io::Result<()> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "当前系统需手动安装。",
    ))
}

#[cfg(any(windows, target_os = "macos"))]
fn invalid(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn 替换前重新校验下载内容() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("release.zip");
        fs::write(&path, b"changed").unwrap();
        let mut file = fs::File::open(path).unwrap();
        assert_eq!(
            verify(&mut file, &"0".repeat(64)).unwrap_err().kind(),
            io::ErrorKind::InvalidData
        );
    }

    #[test]
    fn zip条目不能越过解压目录() {
        let temp = tempfile::tempdir().unwrap();
        let output = temp.path().join("payload");
        fs::create_dir(&output).unwrap();
        let path = temp.path().join("release.zip");
        let mut archive = zip::ZipWriter::new(fs::File::create(&path).unwrap());
        archive
            .start_file(
                "release/sidecar/../../../escaped",
                zip::write::SimpleFileOptions::default(),
            )
            .unwrap();
        archive.write_all(b"escaped").unwrap();
        archive.finish().unwrap();
        let exe = std::ffi::OsStr::new("应用.exe");
        assert!(extract_portable(fs::File::open(path).unwrap(), &output, exe).is_err());
        assert!(!temp.path().join("escaped").exists());
    }
}
