# 实施与验证

- [x] App：先写激活前读取、广播后重读的失败用例；覆盖目录状态、启用行、配置缺口、模型槽和配置入口。首次 Red：6 条中 1 条因能力行仍是旧值失败。
- [x] App：单次成功响应共用投影；补重读失败保留两张旧表的用例。`use-catalog-invalidation` 保持按修订号触发；`live-state` 的 `hydrate` 只覆盖传入字段，失败时不派发两表。
- [x] Host：合成插件用可控 Promise 阻塞激活，核对激活中 `plugin.list` 的 `enablement`、放开后的广播与再次读取。补建 `@topos/host...` 后，`daemon-lifecycle.test.ts` 25 条通过。
- [x] 变异检验：将失效重读临时改回只更新 `pluginCatalog`，App 局部 6 条中 1 条失败；恢复后 `host-commands.ts` 的 SHA-256 与变异前同为 `b4709c7a36cc998025b0cf9f0f253f9917cd489f0a0886a819ad198b48e83d1d`。
- [x] App 全包测试：补建 `@topos/ui`，更新旧行为断言后，560 个文件、3508 条通过。
- [x] App/Host typecheck、lint 与 Sumi `run check`：全部通过。App typecheck 首轮因 `@topos/plugin-ui-api` 缺构建产物失败，补建后复跑通过。
- [ ] Host 全包测试：232 个文件中 228 个通过；1353 条中 1344 条通过、9 条失败。失败集中在 4 个进程夹具用例文件，原因是当前沙箱 `spawnSync ps EPERM`，无法在此环境完成这项门禁。

## 未决

消息通道连接与插件开关的关系待用户确认，不属本次修复。

用户实际安装包、插件页截图与对应日志尚未取得；本次只确认并修复已复现的界面状态旧值缺口。

## 消息通道提供方动态目录（续作）

- [x] 读取 `diagnosis-channels.md` 并核对插件槽公开契约：`consumers(id)` 实时读取，插件侧无成员变化订阅。
- [x] Red：真实注册表、槽访问面和拥有方运行时用例中，拥有方先启动、提供方后到时目录仍为空；2 条中 1 条失败。提供方先到的对照通过。
- [x] Green/Wire：拥有方在控制、运行物化、出站投递和后台检查前串行重读槽；集合变化时调用 `replaceAdapters`，保留原引擎及存储。独立提供方后到时，正在发送的消息曾因重建原适配器变为 `uncertain`；为此新增先红后绿的用例，并复用未变化的适配器。
- [x] 回归：跨包用例覆盖后到、撤销、先到、已有连接、绑定、待投递记录和发送中的消息；拥有方全包 31 个文件、101 条通过；跨包用例及插件边界门禁 8 个文件、71 条通过；拥有方 typecheck、lint 通过；接受包 lint 通过。
- [x] 变异检验：临时删除 `connectorControl` 的重读后，最终跨包用例 3 条中 2 条失败；从备份恢复后 `cmp` 相同，两份 SHA-256 均为 `576f8cc5fc63bab1687430dfbcb76b7f3f8eb93b9353151a35076f1fb75d4e3e`。
- [x] Sumi `run check` 返回 `PASS`。
- [ ] 接受包全量 typecheck 在本 worktree 报缺少其它插件的构建入口（`@topos/plugin-automation/node/dispatch`、`@topos/plugin-web` 等）及既有类型错误；当前新增测试文件无单独诊断。该包的边界与新增行为用例已运行，类型门禁仍待依赖构建产物齐备后复跑。

## 消息通道目录审查修订（本 worktree）

- [x] B-1：退役写入失败后配对与引擎数组保持一致，后续重试持久化；跨包用例先红后绿。
- [x] B-2：启动时归位先到提供方的连接；关闭期禁止刷新；跨包用例先红后绿。
- [x] C-1：逐条跳过非法或重复贡献并报告，后台刷新失败仍结算待投递；运行时与跨包用例先红后绿。
- [x] C-2：换代时中断并关闭旧适配器，连接状态不变；跨包用例先红后绿。
- [x] 覆盖撤销后的健康状态、暂停投递与轮询中断，以及后台持续刷新。
- [x] 两项指定变异检验与最终包级门禁：见本轮验证记录。

### 审查修订变异记录

- B-1：临时恢复旧条目下标回查并取消失败后的配对同步，定向 10 条中 1 条失败（`checkedAdapters` 收到 `undefined`）；恢复后 `channel-runtime.ts` 的 SHA-256 前后均为 `2e27a95f5d1f1817c52657bf70e1d563956efcde29ce1721ec129d8f88623bb9`，`cmp` 相同。随后为满足行数门禁删去冗余的外层停止判断，最终文件哈希另计。
- B-2：临时删去启动归位，定向 10 条中 1 条失败（健康状态仍为 `configuration-required`）；恢复后 `engine.ts` 的 SHA-256 前后均为 `3bb2e722e15c6afe5c31abdd87f6376682400ef95897a1ee15cfc82d64b1958e`，`cmp` 相同。随后将重启恢复逻辑移至 `engine-state.ts`，最终文件哈希另计。
- 后台刷新：临时删去 tick 的刷新，定向 10 条中 1 条失败（后到提供方的连接仍为 `configuration-required`）；恢复后 `channel-runtime.ts` 的 SHA-256 前后均为 `2e27a95f5d1f1817c52657bf70e1d563956efcde29ce1721ec129d8f88623bb9`，`cmp` 相同。

### 审查修订最终验证

- `@topos/plugin-assistant-channels`：31 个测试文件、102 条通过；typecheck、lint 均退出 0。
- `@topos/plugin-acceptance`：新增跨包用例与六份边界门禁共 7 个文件、72 条通过；lint 退出 0。
- Sumi `run check`：`PASS`（delta）；`git diff --check` 退出 0。
- 未操作 git 元数据；未改平台包。验收包全量 typecheck 与全量测试不在本轮验证范围；此前 change 已记录其依赖构建入口不足。
