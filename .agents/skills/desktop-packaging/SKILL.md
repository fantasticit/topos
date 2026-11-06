---
name: desktop-packaging
description: 要打桌面端安装包时使用——macOS 的 dmg、Windows 的安装版与免安装版。含在 macOS 上交叉编译 Windows 包的完整步骤、三样必须换成目标平台的料，以及每次都要做的产物校验。
---

# 桌面端打包

`topos-desktop` 的三种产物怎么打、打完怎么验。**本目录是唯一来源**，Claude、Codex 与 Cursor 共用。

## 打包只构建；质量证据取回执，不在打包时重跑全仓

**用户 2026-10-29 裁决**（`openspec/changes/topos-incremental-build`）：打包这条链只做构建，
不再先跑 `pnpm -r run build && lint && typecheck && test`。质量证据改为**被打包的这棵 tree
已经过推送门禁**，打包前按下面三步核对，任何一步不过就不打：

```bash
git status --porcelain            # 1. 必须为空：打的就是已提交的内容，没有并行改动混进来
node tools/affected-tests-receipt.mjs verify   # 2. 当前 HEAD 的 tree 有受影响测试回执
git branch -r --contains HEAD     # 3. 要发给别人的包：HEAD 必须已在远端（推送门禁跑过）
```

- 第 2 步失败：先跑 `pnpm verify:affected`（与推送门禁同一套受影响测试，通过后写回执），
  再回来打包。回执按 tree 认，改任何非文档文件都会失效。
- 第 3 步只对「要交给别人」的包是硬条件；本机自测的包可以只过前两步。
- **回执证明的是「相对 `origin/main` 的受影响测试通过」**。在 `main` 本身上打包时回执是
  0 个测试计划——那一份 `main` 的证据是逐个合入 PR 的推送门禁，不是这张回执。正式发版走
  CI（`desktop-release.yml`），那里有一次完整门禁。

旧规矩的理由是「工作树里常有并行 agent 在改代码，打包会撞上别人的中间态」（实测撞到过
`@topos/host` 编不过、`plugin-team` 缺导出、`ProcessCard` 引用不存在的组件）。那件事现在由
独占 worktree（`control/rules/git-workflow.md`）加第 1 步的洁净检查挡住；全仓测试本来也挡
不住它——中间态照样会让 `beforeBuildCommand` 挂在半路。

**构建按输入内容哈希复用**（`packages/topos-desktop/scripts/incremental-build.mjs`）：
`beforeBuildCommand` 里那一次 `prepare-bundle` 在源码、锁文件、发行清单、打包脚本、目标三元组、
Node 都没变、且上次产物原样还在时直接跳过构建与铺包；任何一项变了照常全量。要排除缓存因素：
`TOPOS_REBUILD=1 pnpm exec tauri build …`（或 `node scripts/prepare-bundle.mjs --rebuild`）。

## 一、macOS（原生，最省事）

```bash
cd packages/topos-desktop
TOPOS_TARGET_TRIPLE=aarch64-apple-darwin \
  pnpm exec tauri build --target aarch64-apple-darwin
```

产物两个，都在 `src-tauri/target/aarch64-apple-darwin/release/` 下：`bundle/macos/小搭.app` 与 `bundle/dmg/小搭_<版本>_aarch64.dmg`（产品名取 `tauri.conf.json` 的 `productName`，现为「小搭」）。**落点随 `--target` 变**。

**Cargo 编译目录**：`tauri build` / `tauri dev` 用的仍是当前 worktree 的 `src-tauri/target`，
上面与下文的产物路径因此不变。只有桌面包 `test` 里的 `cargo test` 经 `scripts/cargo-test.mjs`
走 `<git-common-dir>/topos-cache/cargo-target/desktop-test`，各 worktree 共享。**别把
`CARGO_TARGET_DIR` 手动指到共享目录再打包**：`tauri-build` 把 sidecar 与 Node 拷进
`<target>/<profile>/`，共享之后一棵树会装进另一棵树的资源（理由见 `cargo-test.mjs` 文件头）。

**本机链接会撞 SDK 欠账**：凡要链接的步骤临时带上
`SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk`（原因见 CLAUDE.md「已知欠账」；
别写进任何脚本）。§2 交叉编译同理。

**macOS 原生包里那份 Node 是构建机自己的那个。** `nodeBinarySource()`
（`build-sidecar.mjs`）先 `trim()` 再判空，**空串与纯空白也回退**，所以不给那个环境变量时，
本机 Node 是 v24 就把 v24 装进包里，而 CI 的 `NODE_VERSION` 是 22.17.0——**本机包与 CI 包
因此不是同一个 Node**。要对齐就显式给 `TOPOS_NODE_BINARY`；原生包不给也能用，只是别
拿它当"和发版包一致"的证据。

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
A=".../bundle/macos/小搭.app"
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
| `llvm-rc`                  | 见下「llvm-rc 从哪来」               | `build.rs` 里 `tauri-winres` panic：`NotAttempted("llvm-rc")`           |

#### llvm-rc 从哪来

`tauri-winres` 要把图标和版本信息编进 exe，交给 `embed_resource`，而它对 `*-pc-windows-msvc`
默认找 `llvm-rc`；找不到就 `.manifest_required().unwrap()` 直接 panic。**这不是链接错误，
它出现在 223 个依赖全部编译成功之后**，日志里长这样：

```
error: failed to run custom build command for `topos-desktop`
  panicked at tauri-winres-0.3.6/src/lib.rs:543:
  called `Result::unwrap()` on an `Err` value: NotAttempted("llvm-rc")
```

**`rustup component add llvm-tools` 不管用**——那套里有 `llvm-ar`、`llc`、`rust-lld`，
没有 `llvm-rc`（实测确认）。Xcode 的工具链里也没有。

本机没装 Homebrew 时，从 LLVM 官方 release 流式抽一个出来即可，**不必落地整个 1.57 GB
的包**，也不必装 Homebrew：

```bash
curl -fsSL https://github.com/llvm/llvm-project/releases/download/llvmorg-23.1.1/LLVM-23.1.1-macOS-ARM64.tar.xz \
  | tar -xJ -C <某个目录> --strip-components=1 '*/bin/llvm-rc'
```

抽出来的 `llvm-rc` 只有 814 KB（实测 814,736 字节，`--version` 自报 23.1.1），
且**静态链接**（`otool -L` 只有 libSystem / libz / libc++），单独一个文件就能跑，
不需要 `libLLVM.dylib`。**上面那个资产名是 ARM64 的**；Intel Mac 换成
`LLVM-<ver>-macOS-X64.tar.xz`——这份文档通篇在讲别把宿主平台的料装进目标平台，
这一格也一样。**别从别处随手捡一个 `llvm-rc` 就用**：同版本号的 llvm-mingw 那份链
`@rpath/libLLVM.23.1.dylib`，单文件拿走跑不起来，报的错也和这里说的对不上号。`embed_resource` 认 `RC` / `RC_$TARGET`
两个环境变量，把路径喂进去就行（见下面的打包命令）。

Node 版本要与 CI 的 `NODE_VERSION` 对齐（见那份 workflow）。

两个原生包「`pnpm install` 时就有」是因为根 `package.json` 的 `pnpm.supportedArchitectures`
列了 `current` + `win32` / `x64`。sidecar 与 `plugin-catalog/` **都按目标三元组取料**
（`buildSidecar` 把三元组传给 `stageSidecar` 与 `stagePluginCatalog`）；目标那一份没装时铺设当场报错，
不会退回去装构建机那一份。

### 打

```bash
cd packages/topos-desktop
RC=/路径/llvm/bin/llvm-rc \
TOPOS_TARGET_TRIPLE=x86_64-pc-windows-msvc \
TOPOS_NODE_BINARY=/路径/node-v22.17.0-win-x64/node.exe \
TOPOS_NODE_VERSION=v22.17.0 \
  pnpm exec tauri build --target x86_64-pc-windows-msvc --runner cargo-xwin
```

产物：`src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/小搭_<版本>_x64-setup.exe`。

开打之前先 `rm -rf src-tauri/binaries`（理由见 §1）；`SDKROOT` 照 §1 带上。

日志里这几条**是正常的**，别当成失败：

- `lld-link: Cannot use debug info ... LNK4099` —— 缺 pdb 的调试信息警告，不影响功能
- `Cross-platform compilation is experimental` —— Tauri 自己的提醒
- `Signing ... skipping` —— 仓库里没有证书，也不该有

**只要免安装版的话，最后一条失败是可以收下的**：macOS 上没有 `makensis.exe`，于是
`failed to bundle project: failed to run command makensis.exe` ——**这一步之前 exe 已经
链接好了**（日志上一行就是 `Built application at: .../topos-desktop.exe`），而绿色版要的
四样料（主程序、`topos-host.exe`、`sidecar/`、`plugin-catalog/`）到这时全都齐了。想确认就看有没有那行 `Built application at:`，别看最后的退出码。

## 三、Windows 免安装版（绿色版）

**不进「添加或删除程序」、不主动写注册表。首次运行会创建带通知身份的开始菜单快捷方式；卸载时退出应用、删除解压目录，并删除开始菜单中的「小搭」快捷方式。**

Windows 上的 `topos-desktop.exe` **不是自包含的**，所以绿色版是一个目录而不是单个 exe。布局由 Rust 侧那两条路径规则决定（`src-tauri/src/lib.rs`）：

- `bundled_node()` → `current_exe().parent().join("topos-host.exe")`，即 **exe 同级**，文件名写死
- `sidecar_entry()` → `BaseDirectory::Resource`，而 `tauri-utils` 的 `resource_dir_from` 里 **Windows 直接返回 exe 所在目录**
- `bundled_plugin_catalog()` → 同样按 `BaseDirectory::Resource` 解析 `plugin-catalog`，且要求里面有 `plugin-catalog.json`；
  找不到就不给后台服务传插件目录，**界面起得来、插件一个都没有**

于是平铺在一起即可（与 NSIS 装出来的布局一致；以 `scripts/portable-package.mjs` 的
`preparePortableStaging` 为准）：

```
小搭-<版本>-windows-x64-portable/
  小搭.exe         ← target/<triple>/release/topos-desktop.exe，可改名
  topos-host.exe   ← 同目录那个，名字不许改
  sidecar/         ← src-tauri/sidecar 整份
  plugin-catalog/  ← src-tauri/plugin-catalog 整份（插件包 + 它们的 node_modules + plugin-catalog.json）
  使用说明.txt     ← portableReadme() 生成，告诉用户别把 exe 单独拷走
```

主程序可以改名（`bundled_node_name()` 写死找 `topos-host.exe`，与主程序叫什么无关）；**其余几样的名字不能动**。

### 固定入口与输出目录

**这条入口只在 Windows x64 上跑得动。** `package-portable.mjs` 的 `assertHostPlatform()`
要求 `process.platform === 'win32' && process.arch === 'x64'`，还要 `tar.exe --version`
过得去；在 macOS 上它**第一步就退出**，只留一行

```
[package-portable] 失败：Windows x64 免安装包只能在 Windows x64 环境原生构建
```

这是刻意的门禁不是缺陷（脚本用 Windows 自带 `tar.exe` 跟随目录联接写 ZIP，那套机制本身
只有 Windows 有）。**在 macOS 上要免安装版，走 §2 交叉编译出四样料，再直接调用
`portable-package.mjs` 导出的 `preparePortableStaging` 铺 staging（它在 macOS 上用目录软链）、
`validatePortableTree` 校验**——别手抄布局：手抄最容易漏掉的就是 `plugin-catalog/` 与 `使用说明.txt`。输出路径和
文件名照下面这份，别另起一套。**压包那一步千万别直接 `zip -r`**：本章末尾
「在 macOS 上压这个 zip」那节说明了为什么，踩进去打出来的是个中文名全乱的废包。

按开头「打包只构建」一节核对回执后，在 Windows x64 上统一从仓库根目录执行：

```bash
pnpm --filter topos-desktop package:portable
```

产物固定落在：

```text
packages/topos-desktop/src-tauri/target/portable/小搭-<版本>-windows-x64-portable.zip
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
中抽取关键文件复验目录结构和二进制格式。这个缓存只省掉内容完全相同的 Release 重建；
质量证据与其它打包方式相同，按本文开头「打包只构建」那一节核对回执，源码变了回执随之失效。

### 在 macOS 上压这个 zip：文件名编码会把包直接废掉

产品名「小搭」是中文，而**macOS 自带的 `zip` 不写 UTF-8 文件名标记**（ZIP 通用位 11）。
它打出来的包在 Windows 上解压会得到乱码的文件夹名与主程序名，用户根本无从下手。
**这一条不体现在任何 `file -b` 校验上**，本机 `unzip` 解出来也完全正常，只有到了
Windows 才暴露。

在本机验出这一位的办法是拿 Python 读（`flag_bits & 0x800`，见下）——它对未置位的名字
按 **CP437** 回退解码，「小搭」会打成 `σ░ÅµÉ¡`。**别把这串当成 Windows 上会看到的样子**：
资源管理器用的是系统 ANSI 代码页（简体中文是 GBK），乱得不一样。判据是那一位，
不是某串具体的乱码。

两条死路，别试：

- `zip -UN=UTF8` —— Apple 改过的 Info-ZIP 3.0 不认：`short option 'N' not supported`
- `ditto -c -k` —— 同样不写标记，而且它还会把顶层目录吃掉，只打里面的内容

可用的是 Python 的 `zipfile`：非 ASCII 名字它会自动置上那一位，比 `Compress-Archive` 那条路快得多：

**顶层目录名必须与正规脚本一致**：`portable-package.mjs` 的
`folderName = `小搭-${version}-windows-x64-portable``。手工收集时另起一个短名字
（比如只叫 `小搭`），包能用，但与 CI 产物对不上，拿到的人会以为下错了东西。

```python
import os, zipfile

# 布局：<staging>/小搭-0.0.1-windows-x64-portable/{小搭.exe, topos-host.exe, 使用说明.txt, sidecar/, plugin-catalog/}
staging = ".../target/portable/stage"          # ← 内层文件夹的**父目录**
folder  = "小搭-0.0.1-windows-x64-portable"
out     = ".../target/portable/" + folder + ".zip"

with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    for root, dirs, files in os.walk(os.path.join(staging, folder), followlinks=True):
        dirs.sort(); files.sort()
        for name in files:
            if name == ".DS_Store":
                continue
            full = os.path.join(root, name)
            z.write(full, os.path.relpath(full, staging))   # ← 基准是 staging，不是那个文件夹
```

**`relpath` 的基准取错，就复刻了上面刚说的 `ditto` 那个毛病**：基准若给成
`os.path.join(staging, folder)`，压出来的顶层直接是 `小搭.exe` / `sidecar/`，
外壳没了——而 UTF-8 那道校验对它全绿，抓不出来。`followlinks=True` 是因为
铺 staging 时可能用硬链接或目录联接。

**验的时候不能只看 `unzip -l`。** 用 Python 读回来：

```python
z = zipfile.ZipFile(path)
names = z.namelist()

# 1. 非 ASCII 名字的 UTF-8 位必须全是 1
bad = [i.filename for i in z.infolist()
       if any(ord(c) > 127 for c in i.filename) and not (i.flag_bits & 0x800)]

# 2. 顶层只有一个文件夹，名字与 folderName 一致。
#    **按 `/` 切前缀，不要去 namelist 里找 "…/" 这个条目**——上面那段只 `z.write`
#    文件，压根不写目录条目，照字面找会得出"包是坏的"。
tops = {n.split("/")[0] for n in names}

# 3. 必需件在位（小搭.exe、topos-host.exe、使用说明.txt、sidecar/bin/topos-host.mjs、
#    sidecar/sidecar.json、plugin-catalog/plugin-catalog.json、koffi win32 .node）；
# 4. CRC 全对；5. 零个 macOS 垃圾
z.testzip()
```

`bad` 与 `testzip()` 都要是 `None`/空，`tops` 只有一项。再解出来跑一遍 §四 的全包扫描——
**手工压包绕过了 `package-portable.mjs` 的全部校验，这几步得自己补回来。**

**`sort`、`cut` 这类命令在这里会报 `Illegal byte sequence`**，别拿它们做这道校验：
不是中文名本身有问题，是 macOS 的 `unzip -l` 把名字打成了非法 UTF-8 字节。

## 四、产物校验（每次都做）

交叉编译最容易安静出错的地方就是**把宿主平台的料装进了目标平台的包**。包打得出来、装得上，只是 sidecar 起不来，界面永远停在"连接中"。

```bash
file -b <包内>/topos-desktop.exe                     # 要 PE32+ (GUI) x86-64
file -b src-tauri/binaries/topos-host-<triple>.exe    # 要 PE32+ (console) x86-64
file -b src-tauri/sidecar/node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node
cat src-tauri/sidecar/sidecar.json                    # triple 与 node 都必须和目标输入一致
```

**一件 Mach-O 都不许有——范围是整个包，不只是上面几件。** `buildSidecar` 末尾有一道门禁
（`scripts/native-binary-gate.mjs`）按文件头（Mach-O / PE / ELF，不看文件名）扫 `sidecar/`、
`plugin-catalog/` 与本次放进 `binaries/` 的 Node，格式或架构与目标不符就让构建失败；打完仍要对
**解出来的成品**再扫一遍，因为主程序与打包步骤在那道门禁之后：

```bash
find <解出的包根> -type f -print0 | xargs -0 file | grep -E 'Mach-O|ELF'   # Windows 包：必须无输出
ls <包根>/plugin-catalog/node_modules/@koromix
                                          # Windows x64 包：只该有 *-win32-x64
```

曾经撞到过：门禁加上之前，交叉打的 Windows 包里 `plugin-catalog/` 装着 darwin-arm64 的 sharp 与 koffi，
win32-x64 的一件都没有——包打得出来、装得上，依赖原生模块的插件一激活就失败。

绿色版还要多验一步：按上面那几条路径规则确认 `topos-host.exe`、`sidecar/bin/topos-host.mjs` 与
`plugin-catalog/plugin-catalog.json` 真的落在该在的位置。

**交叉打包时 `TOPOS_NODE_BINARY` 与 `TOPOS_NODE_VERSION` 必须成对提供。** 前者决定实际复制
进包的目标平台 Node，后者写入 `sidecar.json`；自定义 Node 却不提供版本时，`buildSidecar`
会当场拒绝，避免把构建机的 `process.version` 冒充成包内版本。`sidecar.json` 负责证明版本与
三元组，`file -b` 负责证明二进制格式；两道都要过，不能互相替代。

## 五、发版走 CI，不用本机产物

`workflow_dispatch` 触发 `desktop-release`，`platform` 选 `all` 或单个切包，`publish` 勾上才建 Release（草稿）。

本机交叉编译的包**只适合自己验**：Tauri 标着 experimental，而 CI 上 Windows 包是在真 Windows runner 上原生编的。

## 已知的坑

- **NSIS 那份改不出免安装版**：`nsis` target 只出安装器，绿色版必须自己收集文件。
- **包不小，zip 一次要点时间，别以为卡住了**：`plugin-catalog/` 带着全部发行插件的产物与运行期依赖，
  免安装版 zip 有上万个条目。体积数字以 `openspec/changes/topos-unified-plugin-boundary/diagnostics/hardcut-desktop-acceptance.md` 的最新记录为准。
- **插件目录里多了一份 PDFium 的 wasm**（`@topos/plugin-document-render` → `@topos/document-render` →
  `@hyzyla/pdfium`，包解开约 12 MB，其中 `dist/pdfium.wasm` 3.99 MB；宿主的 sidecar 不依赖渲染库）。
  wasm 与平台无关，**不是**第四样「必须换成目标平台的料」，门禁也不扫它；但它按 `import.meta.url` 读同包的
  `dist/pdfium.wasm`，每个切包都要验它真的铺进了 `plugin-catalog/node_modules/@hyzyla/pdfium/dist/`
  （少了它，文档渲染在第一次光栅化时才失败，启动不报错）。
  LibreOffice **不进包**（`openspec/changes/topos-office-render` 裁决：只探测本机已装）。
- **插件目录只收 `package.json#files`**（外加 `package.json` 与 README / LICENSE）。插件运行期要读的文件
  不在 `files` 里时，补进那个包的 `files`，别去放宽 staging。
