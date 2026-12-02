# Q4 合入集成分支：冲突解决回执

日期：2026-11-26（本机时区）。本轮仅合并 Q2/Q4 的公共契约与验证接线，不新增界面、不改变原回执中的能力完成口径。场景 ID：无新增视觉场景；Q2/Q4 已有场景与能力范围仍以各自回执为准。

## 合并结果

- `control-contribution.ts` 统一拥有一个 `PluginControlContribution` 与一个 `controlContribution`；保留 `methods`、`dataScope`，增量保留 `modelSlots` 及其冻结副本。根入口只 re-export，不再维护第二份工厂。
- `PluginControlContext` 同时保留 Q2 的 `completePrompt`、`processTasks` 和 Q4 的 `modelCalls`。文本完成端口与协议适配端口的输入输出、凭据边界不同，保留各自名称；宿主真实 `plugin.call` 的 `controlContextOf` 同时装配三个端口。Q2/Q4 消费方无需改名，类型检查通过的范围见表。
- node-api 与 host 的 Vitest 别名均保留两侧内容；runtime 与图片能力的测试配置补上合并后新增依赖所需的公开 `core/plugin-control` 入口别名，避免根别名吞掉子入口。
- `core-modules.json` 保留双方全部映射，逐项对比 Git stage 2/3 的 JSON 条目均未丢失。未删除任何能力或测试，未改守卫、依赖声明或锁文件。
- Q4 的 node-api 类型检查源码映射会被 build 继承，导致 TS6059 并向依赖源码目录发射产物。构建配置覆盖为仅保留本包 `@/` 别名，依赖走公开 dist；清理本轮生成的 1080 个未跟踪编译文件。先构建现有 contract/core/runtime 依赖后，常规 node-api build 与 host typecheck 均通过。
- Q4 收件队列的去重历史追加与截断改为一个等价数组表达式，修复函数 101 行超出 100 行的 lint 阻断；相关 24 条行为用例与包 typecheck/lint 通过。未改变核心行为，因此未新增测试或迁移用例。

## 验证

执行 `pnpm --filter @topos/plugin-node-api build`：通过。另执行 `@topos/plugin-contract`、`@topos/core`、`@topos/plugin-runtime` 的 `build` 更新本地产物，均通过；未改这些包的产品源码。

下表每包均执行 `pnpm --filter <包名> typecheck`、`pnpm --filter <包名> lint`，Vitest 命令见下方。最终定向测试合计 117 条通过；22 包 lint 通过。缺依赖的测试属于加载阻塞，不能算通过。

| 包                                  | typecheck                  | lint | 定向 Vitest        |
| ----------------------------------- | -------------------------- | ---- | ------------------ |
| `@topos/plugin-node-api`            | 通过                       | 通过 | 15 条通过          |
| `@topos/host`                       | 通过                       | 通过 | 6 条通过           |
| `@topos/plugin-runtime`             | 通过                       | 通过 | 7 条通过           |
| `@topos/plugin-terminal`            | 缺少 node 类型与工作区安装 | 通过 | 缺少 Vitest 安装   |
| `@topos/plugin-development`         | 缺少 node 类型与工作区安装 | 通过 | 缺少 Vitest 安装   |
| `@topos/plugin-side-inquiry`        | 缺少 node 类型与工作区安装 | 通过 | 缺少 Vitest 安装   |
| `@topos/plugin-learning`            | 缺少 node 类型与工作区安装 | 通过 | 缺少 Vitest 安装   |
| `@topos/plugin-ssh`                 | 缺少 node 类型与工作区安装 | 通过 | 缺少 Vitest 安装   |
| `@topos/plugin-document-workshop`   | 缺少 node 类型与工作区安装 | 通过 | 缺少 Vitest 安装   |
| `@topos/plugin-code-intelligence`   | 缺少 node 类型与工作区安装 | 通过 | 缺少 Vitest 安装   |
| `@topos/plugin-automation`          | 通过                       | 通过 | 16 条通过          |
| `@topos/plugin-skill`               | 通过                       | 通过 | 26 条通过          |
| `@topos/connector-netease-mail`     | 缺少工作区依赖链接         | 通过 | 缺少工作区依赖链接 |
| `@topos/plugin-voice-input`         | 通过                       | 通过 | 6 条通过           |
| `@topos/plugin-image-generation`    | 通过                       | 通过 | 17 条通过          |
| `@topos/plugin-browser-operation`   | 缺少 node 类型与工作区安装 | 通过 | 缺少 Vitest 安装   |
| `@topos/plugin-local-input`         | 缺少 node 类型与工作区安装 | 通过 | 缺少 Vitest 安装   |
| `@topos/plugin-assistant-channels`  | 通过                       | 通过 | 24 条通过          |
| `@topos/assistant-channel-telegram` | 缺少 node 类型与工作区安装 | 通过 | 缺少 Vitest 安装   |
| `@topos/assistant-channel-slack`    | 缺少 node 类型与工作区安装 | 通过 | 缺少 Vitest 安装   |
| `@topos/assistant-channel-discord`  | 缺少 node 类型与工作区安装 | 通过 | 缺少 Vitest 安装   |
| `@topos/assistant-channel-dingtalk` | 缺少 node 类型与工作区安装 | 通过 | 缺少 Vitest 安装   |

定向测试实际命令（没有运行全仓测试）：

```sh
pnpm --filter @topos/plugin-node-api exec vitest run test/model-call-access.test.ts test/model-binding-access.test.ts test/scoped-documents.test.ts test/node/pty-supervisor.test.ts
pnpm --filter @topos/host exec vitest run test/plugin-model-calls.test.ts test/plugin-process-tasks.test.ts test/plugin-control-completion.test.ts test/plugin-process-scope.test.ts
pnpm --filter @topos/plugin-runtime exec vitest run test/control-model-slots.test.ts test/control-contract.test.ts
pnpm --filter @topos/plugin-terminal exec vitest run test/
pnpm --filter @topos/plugin-development exec vitest run test/
pnpm --filter @topos/plugin-side-inquiry exec vitest run test/
pnpm --filter @topos/plugin-learning exec vitest run test/
pnpm --filter @topos/plugin-ssh exec vitest run test/
pnpm --filter @topos/plugin-document-workshop exec vitest run test/
pnpm --filter @topos/plugin-code-intelligence exec vitest run test/
pnpm --filter @topos/plugin-voice-input exec vitest run test/transcription.test.ts test/transcription-jobs.test.ts test/settings.test.ts test/control.test.ts test/library.test.ts
pnpm --filter @topos/plugin-image-generation exec vitest run test/edit.test.ts test/edit-control.test.ts test/plugin-entry.test.ts test/wiring.test.ts test/public-surface.test.ts
pnpm --filter @topos/plugin-browser-operation exec vitest run test/session.test.ts test/control.test.ts
pnpm --filter @topos/plugin-local-input exec vitest run test/control.test.ts
pnpm --filter @topos/plugin-assistant-channels exec vitest run test/durable-inbox.test.ts test/strict-source-policy.test.ts test/engine.test.ts test/provider.test.ts test/channel-http.test.ts
pnpm --filter @topos/assistant-channel-telegram exec vitest run test/adapter.test.ts
pnpm --filter @topos/assistant-channel-slack exec vitest run test/adapter.test.ts
pnpm --filter @topos/assistant-channel-discord exec vitest run test/adapter.test.ts
pnpm --filter @topos/assistant-channel-dingtalk exec vitest run test/adapter.test.ts
pnpm --filter @topos/plugin-automation exec vitest run test/node/script-runner.test.ts test/node/dispatch.test.ts test/node/configuration-control.test.ts
pnpm --filter @topos/plugin-skill exec vitest run test/proposal-control.test.ts test/proposal-transaction.test.ts test/control.test.ts test/plugin-entry.test.ts test/skill-source.test.ts
pnpm --filter @topos/connector-netease-mail exec vitest run test/local-drafts.test.ts
```

本轮命令日志位于 `/tmp/q4-<包短名>-{typecheck,lint,vitest}.log`。`git diff --check` 与本轮修改文件的 Prettier 检查通过。

## 未完成、暂存与真机复验

- 13 个新增包尚未安装工作区依赖（七个 Q2 新包、浏览器操作、本机输入、四个渠道）；常规 typecheck 报 TS2688，Vitest 命令不存在。按指令不新增依赖、不改锁文件、不反复重试；请指挥统一安装后复跑表中的失败命令。node-pty 真机原生绑定仍待安装与验收，替身单测通过不代表真实 PTY 已验收。
- 邮件连接器的 node_modules 缺少公开 core 工作区链接；typecheck 报 core/plugin-control 不可解析，Vitest 在加载 core 时失败，待统一安装后复验。
- 已尝试仅 `git add` 本轮解决的十个文件，沙箱报 `Unable to create .../index.lock: Operation not permitted`，未暂存成功。六个原冲突文件的内容已去除冲突标记，索引 stage 仍由指挥 `git add` 清除；不提交、不推送。
- 未做桌面真机验证。真实 RPC 网络联调、PTY 与子进程回收、供应商转写/图片、浏览器私有管道及授权、渠道实际账号、Q1/Q5 接线仍遵循 Q2/Q4 原回执中的复验清单；不把本轮公共契约合并当作这些能力已完成。

## Sumi

开工 `boundary confirm` 成功；已运行 task/context。`node ./node_modules/@fantasticit/sumi/dist/bin.js run check` 退出码 0，`PASS check#r20261127043440387-f0f68c`，tier=delta；五条受保护路径信息，无阻断项。缺依赖的验证限制仍以上表为准。
