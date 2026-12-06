# 梅莉桌面端

> 您的桌面办公搭子。

Tauri 2 薄壳：系统 WebView + 捆绑的 Node sidecar（`@topos/host`）。与 `@topos/cli` **平齐**：一台机器只有一个后台服务，就是 `@topos/host`；`topos daemon start|status|stop|uninstall` 是它的客户端，与桌面应用、开机自启走同一个程序。

## 体积目标

安装包目标 **40–70 MB**（按平台×架构各打一份）。不捆绑 Chromium，不压缩 Node 二进制。

## 三端依赖

| 端   | 包              | 职责                   |
| ---- | --------------- | ---------------------- |
| 宿主 | `@topos/host`   | 组合根、控制面、多会话 |
| 界面 | `@topos/app`    | React 转录与管理工作台 |
| 壳   | `topos-desktop` | 窗口 / spawn / 更新器  |

## 切包

- `macos-arm64`
- `macos-x64`
- `windows-x64`
- `linux-x64`

Linux 依赖 **webkit2gtk**，安装说明见发行注记；不为它回退 Electron。

## 与 CLI 的关系

同一套 `@topos/core` 与 `AGENT_HOME`。GUI 不 `spawn('topos')`，不 import `@topos/cli`。同一 `sessionId` 由会话锁互斥。

## 导出对照 `topos report`

现场导出仍走 CLI：`topos report <runId>`。桌面只负责呈现与驱动 sidecar。

## 打包

```bash
cd packages/topos-desktop
pnpm exec tauri build --config "$(node scripts/product-name.mjs config)"
pnpm exec tauri build --target x86_64-apple-darwin --config "$(node scripts/product-name.mjs config)"
```

`beforeBuildCommand` 是 `node ./scripts/prepare-bundle.mjs`：先构建 sidecar 的依赖闭包与
桌面发行策略（`distribution/topos-plugin-bundles.json` 的 `desktop` profile）选中的插件，
再构建 `@topos/app`，最后由 `scripts/build-sidecar.mjs` 铺出：

- `src-tauri/binaries/topos-host-<三元组>` —— **Node 本体**，进 `externalBin`，
  最终躺在 `Contents/MacOS/topos-host`；
- `src-tauri/sidecar/` —— host 依赖闭包的包树，进 `resources`，
  最终躺在 `Contents/Resources/sidecar/`；
- `src-tauri/plugin-catalog/` —— 发行策略选中的插件与 `plugin-catalog.json`，进 `resources`。
  插件不靠 host 的依赖闭包进包。

三处都是构建产物，已在 `.gitignore` 里。三步都有增量缓存；`--rebuild` 或 `TOPOS_REBUILD=1` 强制全量。

**为什么铺一棵包树而不是打单文件**：`@topos/core` 的 `prompts/` 与 `assets/`
靠 `import.meta.url` 回推 `../../` 定位。打平了，系统提示词整份装配不出来。

**不交叉编译。** `build-sidecar.mjs` 拷的是当前正在跑的那个 Node，交叉打包会把
宿主平台的 Node 装进目标平台的包里，而这件事不报错——包打得出来，装上去起不来。
四个切包各在自己的原生 runner 上打，见 `.github/workflows/desktop-release.yml`。

发版时同步更新仓库根目录 `package.json` 与 `src-tauri/tauri.conf.json` 的 `version`。
合入主分支后推送对应的 `v<版本>` 标签。工作流核对两处版本与标签一致后构建四个平台的安装包，确认附件完整后发布到
[GitHub Releases](https://github.com/fantasticit/topos/releases)。也可以手动运行工作流验证单个平台，
从 Actions 下载该次运行的构件。

macOS 产物使用临时签名，未经 Apple 公证。首次打开如提示「已损坏」：

```bash
xattr -dr com.apple.quarantine /Applications/梅莉.app
```

## 在 macOS 上打 Windows 包（应急，不是流水线走的路）

`.github/workflows/desktop-release.yml` 第一句就写着**不交叉编译**——四个切包各在自己的
原生 runner 上打。下面这条只是开发者本机想验一下时的应急手段。

```sh
PATH="/opt/homebrew/opt/llvm/bin:$PATH" \
  pnpm exec tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc \
    --config "$(node scripts/product-name.mjs config)"
```

三条前置，**每一条的报错都不提示该怎么办**，所以写在这里：

| 撞到的报错                                                | 真正缺的东西                                                                               |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `cc ... ring-…/curve25519.c` 编不过                       | MSVC 工具链。已由 `Cargo.toml` 里 updater 走 `native-tls` 绕开                             |
| `NotAttempted("llvm-rc")`                                 | `llvm-rc`，在 homebrew 的 llvm 里（**不在缺省 PATH 上**）                                  |
| `linker \`link.exe\` not found`，建议「装 Visual Studio」 | 在 macOS 上装不了。要走 `cargo-xwin`（`cargo install cargo-xwin`），它自带 MSVC 头文件与库 |

**`cargo check` 会骗人**：它不链接，所以第三条要到真构建才现形。

**验产物架构再发布**：主程序与捆绑的 Node sidecar 都该是 `PE32+ x86-64`
（安装器本身是 NSIS 的 32 位壳，那是正常的）。有过一次「与 64 位版本 Windows 不兼容」
的事故，出事点正是这两个给成了 arm64。

```sh
product=$(node scripts/product-name.mjs)
file -b "src-tauri/target/x86_64-pc-windows-msvc/release/$product.exe"
file -b src-tauri/binaries/topos-host-x86_64-pc-windows-msvc.exe
```

## 本机联调

1. 构建 `@topos/host` 后运行 `node packages/topos-host/bin/topos-host.mjs --home <dir>`（入口加载的是 `dist/`）
2. 在界面配模型档案
3. 新建工作区 → 两会话并行一句 → 审批卡片出现在对应会话的转录里
