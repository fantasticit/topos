---
name: desktop-packaging
description: 要打桌面端安装包时使用——macOS 的 dmg、Windows 的安装版与免安装版。含在 macOS 上交叉编译 Windows 包的完整步骤、三样必须换成目标平台的料，以及每次都要做的产物校验。
---

# 桌面端打包

`@topos/desktop` 的三种产物怎么打、打完怎么验。**本文件是唯一来源**，三端（Claude / Codex / Cursor）共用。

## 先跑门禁，别跳

```bash
pnpm -r run test
```

不是形式主义：这个工作树里常有并行 agent 在改代码，实测撞到过三次——`@topos/host` 编不过、`plugin-team` 缺导出、`ProcessCard` 引用了不存在的组件。**它们都不报"打包失败"，而是让 `beforeBuildCommand` 挂在半路**，日志要翻到底才看得出真正的那行。

撞上了就重跑一次：多半是抓到了另一个 agent 的中间态，几分钟后自己就好。

## 一、macOS（原生，最省事）

```bash
cd packages/topos-desktop
TOPOS_TARGET_TRIPLE=aarch64-apple-darwin \
  pnpm exec tauri build --target aarch64-apple-darwin
```

产物两个：`bundle/macos/Topos.app` 与 `bundle/dmg/Topos_<版本>_aarch64.dmg`。

`TOPOS_TARGET_TRIPLE` 是给 `prepare-bundle.mjs` 用来给 sidecar 命名的。**名字与 `--target` 对不上时 Tauri 不报错，只是什么都不打进去**。

## 二、Windows（在 macOS 上交叉编译）

`.github/workflows/desktop-release.yml` 开头写着「不交叉编译」——**那句话描述的是修好之前的状态**。今天这条路是支持的，只要备齐三样目标平台的料。

### 备料

| 料                         | 怎么来                               | 少了会怎样                                                              |
| -------------------------- | ------------------------------------ | ----------------------------------------------------------------------- |
| Windows 版 `node.exe`      | 下 `node-v<版本>-win-x64.zip` 解出来 | `assertNodeBinaryFormat` 当场抛，消息里直接告诉你用 `TOPOS_NODE_BINARY` |
| `@koromix/koffi-win32-x64` | `pnpm install` 装可选依赖时就有      | `stageWindowsLauncher` 当场抛                                           |
| MSVC 链接                  | `cargo-xwin`（自带 Windows SDK）     | 链接期报一堆找不到符号                                                  |

Node 版本要与 CI 的 `NODE_VERSION` 对齐（见那份 workflow）。

### 打

```bash
cd packages/topos-desktop
TOPOS_TARGET_TRIPLE=x86_64-pc-windows-msvc \
TOPOS_NODE_BINARY=/路径/node-v22.17.0-win-x64/node.exe \
  pnpm exec tauri build --target x86_64-pc-windows-msvc --runner cargo-xwin
```

产物：`bundle/nsis/Topos_<版本>_x64-setup.exe`。

日志里这几条**是正常的**，别当成失败：

- `lld-link: Cannot use debug info ... LNK4099` —— 缺 pdb 的调试信息警告，不影响功能
- `Cross-platform compilation is experimental` —— Tauri 自己的提醒
- `Signing ... skipping` —— 仓库里没有证书，也不该有

## 三、Windows 免安装版（绿色版）

**不进「添加或删除程序」、不写注册表，删掉文件夹就是卸载干净。**

Windows 上的 `topos-desktop.exe` **不是自包含的**，所以绿色版是一个目录而不是单个 exe。布局由 Rust 侧那两条路径规则决定（`src-tauri/src/lib.rs`）：

- `bundled_node()` → `current_exe().parent().join("topos-host.exe")`，即 **exe 同级**，文件名写死
- `sidecar_entry()` → `BaseDirectory::Resource`，而 `tauri-utils` 的 `resource_dir_from` 里 **Windows 直接返回 exe 所在目录**

于是三样平铺在一起即可（与 NSIS 装出来的布局一致）：

```
Topos/
  Topos.exe        ← target/<triple>/release/topos-desktop.exe，可改名
  topos-host.exe   ← 同目录那个，名字不许改
  sidecar/         ← 同目录那个整份
```

主程序可以改名（`bundled_node_name()` 写死找 `topos-host.exe`，与主程序叫什么无关）；**另外两样的名字不能动**。

打完压成 zip，并在里面放一份说明——用户第一眼要知道"别把 exe 单独拷走"。

## 四、产物校验（每次都做）

交叉编译最容易安静出错的地方就是**把宿主平台的料装进了目标平台的包**。包打得出来、装得上，只是 sidecar 起不来，界面永远停在"连接中"。

```bash
file -b <包内>/topos-desktop.exe                     # 要 PE32+ (GUI) x86-64
file -b src-tauri/binaries/topos-host-<triple>.exe    # 要 PE32+ (console) x86-64
file -b src-tauri/sidecar/node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node
cat src-tauri/sidecar/sidecar.json                    # triple 与 node 版本要对得上
```

**一件 Mach-O 都不许有。** 绿色版还要多验一步：按上面那两条路径规则确认 `topos-host.exe` 与 `sidecar/bin/topos-host.mjs` 真的落在该在的位置。

## 五、发版走 CI，不用本机产物

`workflow_dispatch` 触发 `desktop-release`，`platform` 选 `all` 或单个切包，`publish` 勾上才建 Release（草稿）。

本机交叉编译的包**只适合自己验**：Tauri 标着 experimental，而 CI 上 Windows 包是在真 Windows runner 上原生编的。

## 已知的坑

- **产物超过 30 MB 发不出去**（对话里的传输上限）。给路径，别试图直接发文件。
- **NSIS 那份改不出免安装版**：`nsis` target 只出安装器，绿色版必须自己收集文件。
- **`sidecar/` 有 80 MB 上下、7000 多个文件**（内置 Node + node_modules），zip 一次要点时间，别以为卡住了。
