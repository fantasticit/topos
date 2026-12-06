# @topos/plugin-development — 开发工作台

为桌面端提供基于本机 Git 的开发辅助能力：在会话中审阅工作区仓库的改动并暂存、取消暂存、提交；创建与工作区隔离的独立开发目录（Git worktree）并为任务登记引用；保存文件恢复点，预览差异后把工作文件恢复到该点。所有 Git 操作都通过宿主授予的受控进程能力执行。

## 能力

- **控制方法（control）**，共 13 个（`src/control.ts` 与 `src/node/`，按用户作用域存储；每次调用都需 `workspaceId`）：
  - 改动审查（`src/node/repository.ts`）：
    - `repository.status` — 读取仓库状态、工作区差异、暂存区差异、`HEAD` 与未跟踪文件列表，并返回由上述内容计算出的快照 `revision`
    - `repository.stage` / `repository.unstage` — 对 `paths` 中的文件执行暂存（`git add`）或取消暂存（`git restore --staged`）
    - `repository.commit` — 以 `message` 提交
  - 独立开发目录（`src/node/checkouts.ts`）：
    - `checkout.create` — 以 `baseRef` 指向的提交创建分离头指针的 worktree
    - `checkout.inspect` — 查看开发目录记录及其引用
    - `checkout.acquire` — 为指定 `sessionId` 登记对开发目录的引用（lease）
    - `checkout.release-lease` — 撤销一条引用
    - `checkout.release` — 移除开发目录
  - 恢复点（`src/node/safety.ts`）：
    - `savepoint.create` — 保存当前工作文件的恢复点
    - `savepoint.preview` — 预览当前文件与恢复点之间的差异
    - `savepoint.restore` — 把工作文件恢复到恢复点（要求 `confirmed: true`）
  - `development.records` — 列出当前工作区的开发工作台记录
- **界面（surface）**：
  - `git-review`「改动审查」，slot `conversation-tab`，`layout: page`，`order: 410`；调用 `repository.*` 方法。
  - `workspace-development`「开发工作台」，slot `settings`，`layout: panel`，`settingsPlacement: pane`，归入 `data-security` 分组（`settingsOrder: 41`）；管理开发目录、引用与恢复点。
- **存储**：用户级，数据目录 `development-workbench`（开发目录记录、引用列表、恢复点记录、仓库写入锁；worktree 本身也建在该目录下的 `checkouts/` 中）。

## 启用与依赖

- 能力键 `development-capability`；`activation` 未声明，按清单契约取缺省值 `next-run`；`defaultEnabled: true`。
- 发行：仅出现在 `desktop` profile，`removable: true`。不在 `cli` profile 中。
- 本机原生能力：`process`，`requestId: "repository"`，唯一可执行项 `git`（`source: system`、`userSelected: true`）。授权策略要点：工作目录只允许 `workspace`；环境变量只继承 `PATH`、`LANG`；`network: false`、`gui: false`；只允许 `terminate` 信号；参数前缀为空、允许追加参数（最多 1024 个、65536 字节）；就绪时限 5000 ms；不自动重启。宿主未提供进程能力时，Git 操作返回 `GIT_UNAVAILABLE`。
- 不声明 `requires`、`dependencies` 与 `modelSlots`。

## 限制与注意事项

- 工作区目录必须是 Git 仓库根目录，否则返回 `REPOSITORY_ROOT_REQUIRED`。
- 除 `repository.status` 与 `development.records` 外，其余操作在同一仓库上串行执行（按仓库根路径加锁），要求存储支持 `runExclusive`。
- 暂存、取消暂存、提交与恢复都要求传入 `expectedRevision`，与当前仓库快照不一致时返回 `STALE_SNAPSHOT`。
- Git 调用固定附加 `--no-pager --literal-pathspecs`；单次输出上限 4 MiB，单次调用 120 秒后终止。Git 以非零码退出时统一返回 `GIT_FAILED`。
- 未跟踪文件逐个读取并计算摘要：单个文件不超过 1 MiB、合计不超过 8 MiB、数量不超过 1000，且必须是仓库内的普通文件，否则返回 `OUTPUT_LIMIT`。
- 选择的文件路径须为相对路径，不得含 `..`、不得指向 `.git`，数量 1–1000；提交说明不超过 16384 字节。
- 恢复点通过 `git stash create` 生成（工作区无改动时取 `HEAD`），并写入引用 `refs/topos-savepoints/<id>`；未跟踪文件不纳入恢复点，会在 `excluded` 中列出。恢复只改写工作文件，不改动暂存区。
- 开发目录仍有引用时，`checkout.release` 返回 `waiting-for-release` 而不移除；目录内有未提交改动时返回 `DIRTY_CHECKOUT` 并保留目录；目录的真实路径或文件系统身份发生变化时返回 `PATH_CHANGED` 并停止操作。
- `checkout.create` 的 `baseRef` 须匹配 `^[A-Za-z0-9][A-Za-z0-9/_.-]{0,200}$` 且不含 `..`。

## 开发

- 构建：`pnpm -F @topos/plugin-development build`（依次构建 `git-review` 与 `workspace-development` 两个界面入口）
- 测试：`pnpm -F @topos/plugin-development test`
- 相关设计裁决：`openspec/changes/topos-desktop-ux-v6/`
