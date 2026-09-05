---
name: desktop-packaging
description: 要打桌面端安装包时使用——macOS 的 dmg、Windows 的安装版与免安装版。含在 macOS 上交叉编译 Windows 包的完整步骤、三样必须换成目标平台的料，以及每次都要做的产物校验。
---

# 桌面端打包

`topos-desktop` 的三种产物怎么打、打完怎么验。**本目录是唯一来源**，Claude、Codex 与 Cursor 共用。

## 先跑门禁，别跳

```bash
pnpm -r run lint && pnpm -r run typecheck && pnpm -r run test
```

（CI 那三条门禁就是这些，见 workflow 的「门禁」一步。）

不是形式主义：这个工作树里常有并行 agent 在改代码，实测撞到过三次——`@topos/host` 编不过、`plugin-team` 缺导出、`ProcessCard` 引用了不存在的组件。**它们都不报"打包失败"，而是让 `beforeBuildCommand` 挂在半路**，日志要翻到底才看得出真正的那行。

撞上了就重跑一次：多半是抓到了另一个 agent 的中间态，几分钟后自己就好。

## 一、macOS（原生，最省事）

```bash
cd packages/topos-desktop
TOPOS_TARGET_TRIPLE=aarch64-apple-darwin \
  pnpm exec tauri build --target aarch64-apple-darwin
```

产物两个，都在 `src-tauri/target/aarch64-apple-darwin/release/` 下：`bundle/macos/象外.app` 与 `bundle/dmg/象外_<版本>_aarch64.dmg`。**落点随 `--target` 变**。

`TOPOS_TARGET_TRIPLE` 是给 `prepare-bundle.mjs` 用来给 sidecar 命名的，**名字必须与 `--target` 对上**。对不上时的行为分两种，第二种才是真正的坑：

- **干净树**：`tauri-build` 的 `copy_binaries` 找不到 `binaries/topos-host-<triple>`，当场报
  `resource path 'binaries/topos-host-…' doesn't exist`，构建失败。
- **打过别的平台的树**：`binaries/` **从不自清**（`stageNodeBinary` 只有 `mkdir` + `copyFile`，
  而 `stageSidecar` 只 `rm` 了 `sidecar/`）——上一次那个 triple 的 Node 还躺在那儿，于是构建
  **成功**，装进包里的是另一个平台的 Node。这正是 §4 要防的「装得上、起不来」。

**换 triple 前先 `rm -rf src-tauri/binaries`。** 本机实测过：那个目录里同时躺着
`topos-host-aarch64-apple-darwin`（105 MB）与 `topos-host-x86_64-pc-windows-msvc.exe`（81 MB）。

### 签名：ad-hoc + 三条豁免，两样缺一不可

配置在 `tauri.conf.json` 的 `bundle.macOS`（`signingIdentity: "-"` 与
`entitlements: "entitlements.plist"`），**不是可选项**。两样各挡一种失败，而且第二样是
第一样引出来的：

- **不签名 → 装上去报「已损坏」。** 不配 `signingIdentity` 时 Tauri 在 macOS 上一个字
  都不说、直接跳过签名，`.app` 里没有 `_CodeSignature/CodeResources`；而主二进制带着
  链接器给的 ad-hoc 签名（`flags=0x20002(adhoc,linker-signed)`），那份签名**声明了有
  封存资源**。声明与事实对不上，签名就是结构性无效——macOS 对无效签名报的正是
  「已损坏，应移到废纸篓」，而不是「无法验证开发者」。**两者的差别是有没有出路**：后者
  可以在「隐私与安全性」里放行，前者没有任何界面路径。
- **签了但不给豁免 → 装得上、起不来。** 签名是整体替换不是叠加：包里那份 Node
  （`topos-host`，来自 nodejs.org，Team ID `HX7739G8FX`）自带的 JIT 与库校验豁免会被
  一起换掉，而 Tauri 重签时会打开强化运行时。实测后果是 `topos-host` 启动即被内核杀掉，
  **退出码 133（SIGTRAP），stdout 与 stderr 全空**——从进程这一侧看不出任何原因。

`entitlements.plist` 里那三条（`allow-jit`、`allow-unsigned-executable-memory`、
`disable-library-validation`）的逐条理由写在文件自己的注释里。

### macOS 产物的校验（`file -b` 之外还要多做四步）

签名这一层的坏法**不体现在二进制格式上**，`file -b` 全绿也照样起不来：

```bash
A=".../bundle/macos/象外.app"
codesign --verify --deep --strict "$A"                 # 要退 0；报 "no resources" 就是没签
codesign -dv --verbose=2 "$A" 2>&1 | grep Sealed       # 要有 Sealed Resources
"$A/Contents/MacOS/topos-host" -e 'console.log(process.version)'   # 要打印版本，不是退 133
"$A/Contents/MacOS/topos-host" "$A/Contents/Resources/sidecar/bin/topos-host.mjs" --help
```

最后一条跑起来后若报「已有一个后台服务正在运行」，那是**通过**：它说明 sidecar 已经进到
业务逻辑了。dmg 打好后在挂载点上再验一次签名——那才是用户真正拿到的那份。

## 二、Windows（在 macOS 上交叉编译）

`.github/workflows/desktop-release.yml` 开头写着「不交叉编译」。**过时的只是它给的理由**
（「这件事不会有任何一处报错」——今天 `assertNodeBinaryFormat` 会当场抛）；**那条策略本身仍然
成立**：CI 的四个切包一律在原生 runner 上打，同一份 workflow 在矩阵注释里又重申了一遍
（「不能用 macos-14 打 x64……真要换 runner，得同时给 `actions/setup-node` 加
`architecture: x64` 并给 `stageNodeBinary` 显式传 source」）。

**本机交叉编译是另一条路，只用来自验**（见 §5），不是"CI 那条可以改成交叉编译"。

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

产物：`src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/象外_<版本>_x64-setup.exe`。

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
象外/
  象外.exe         ← target/<triple>/release/topos-desktop.exe，可改名
  topos-host.exe   ← 同目录那个，名字不许改
  sidecar/         ← 同目录那个整份
```

主程序可以改名（`bundled_node_name()` 写死找 `topos-host.exe`，与主程序叫什么无关）；**另外两样的名字不能动**。

打完压成 zip，并在里面放一份说明——用户第一眼要知道"别把 exe 单独拷走"。

### 固定入口与输出目录

门禁通过后，Windows x64 免安装版统一从仓库根目录执行：

```bash
pnpm --filter topos-desktop package:portable
```

产物固定落在：

```text
packages/topos-desktop/src-tauri/target/portable/象外-<版本>-windows-x64-portable.zip
```

脚本会计算源码与 Release 产物的内容指纹；两边都没变时复用现有 Release，只重新生成
并校验 ZIP。需要排除缓存因素时执行 `pnpm --filter topos-desktop package:portable --rebuild`。
归档阶段用硬链接与
目录联接形成临时布局，再由 Windows 自带的 `tar.exe` 直接跟随联接写 ZIP，不复制整棵
`sidecar/`，也不使用处理大量小文件很慢的 `Compress-Archive`。

Release 与 Cargo 编译缓存不放在当前 worktree，而是放在 `git rev-parse --git-common-dir`
返回目录下的 `topos-cache/portable/`。同一 clone 的所有 worktree 因而共享缓存；Release
条目按「源码指纹 + 构建配方/工具链指纹」隔离，生产源码未变时新 worktree 可直接复用。
最终 ZIP 仍只写到上面的当前 worktree 固定输出目录。整个打包过程持有共享目录锁，多个
worktree 同时请求时串行执行，异常退出遗留的死进程锁会在下一次请求时回收。
源码与配方指纹必须在取得这把锁后计算；共享 Release 发布前还要复核源码指纹，构建期间
源码发生变化时拒绝发布。配方指纹必须覆盖会改变 Rust/Cargo/MSVC 产物的环境变量，但
不能纳入含 worktree 绝对路径且只影响命令查找的 `PATH`，否则同一 clone 无法共享缓存。

共享缓存不能消除真正必须发生的构建：首次 clone、生产源码变化、工具链/目标 Node/构建
配方变化，或显式传入 `--rebuild` 时仍会构建；区别是这些构建共享同一份 Cargo target，
不会因为换了 worktree 就从零编译全部 Rust 依赖。

两个命令都会检查主程序、Node 宿主与 koffi 原生模块确实是 Windows x64 PE，并从 ZIP
中抽取关键文件复验目录结构和二进制格式。这个缓存只省掉内容完全相同的 Release 重建，
不代替本节开头的全仓门禁；同一份源码的门禁证据可以复用，源码发生变化后必须重新跑。

## 四、产物校验（每次都做）

交叉编译最容易安静出错的地方就是**把宿主平台的料装进了目标平台的包**。包打得出来、装得上，只是 sidecar 起不来，界面永远停在"连接中"。

```bash
file -b <包内>/topos-desktop.exe                     # 要 PE32+ (GUI) x86-64
file -b src-tauri/binaries/topos-host-<triple>.exe    # 要 PE32+ (console) x86-64
file -b src-tauri/sidecar/node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node
cat src-tauri/sidecar/sidecar.json                    # 只看 triple，别看 node（见下）
```

**一件 Mach-O 都不许有。** 绿色版还要多验一步：按上面那两条路径规则确认 `topos-host.exe` 与 `sidecar/bin/topos-host.mjs` 真的落在该在的位置。

**`sidecar.json` 里的 `node` 不是包里那份的版本。** `writeStamp` 写的是 `process.version`——
跑 `prepare-bundle.mjs` 的**构建机**那个 Node，与 `TOPOS_NODE_BINARY` 指的目标平台 node.exe
毫无关系（`buildSidecar` 压根没把 `source` 传给它）。本机 Node 恰好同版本时它会给出一次
**虚假的通过**，不同版本时又给出虚假的失败。**包里那份是什么，只有上面 `file -b` 的魔数说了算。**
`triple` 那半是有效的（它就是这次请求的 triple）。

## 五、发版走 CI，不用本机产物

`workflow_dispatch` 触发 `desktop-release`，`platform` 选 `all` 或单个切包，`publish` 勾上才建 Release（草稿）。

本机交叉编译的包**只适合自己验**：Tauri 标着 experimental，而 CI 上 Windows 包是在真 Windows runner 上原生编的。

## 已知的坑

- **NSIS 那份改不出免安装版**：`nsis` target 只出安装器，绿色版必须自己收集文件。
- **`sidecar/` 有 80 MB 上下、6000 多个文件**（内置 Node + node_modules），zip 一次要点时间，别以为卡住了。
