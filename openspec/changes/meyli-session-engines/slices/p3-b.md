# P3-B 回执：宿主审批卡的请求方标记（R01）与按类别取标题

2026-12-01 · 实现代理 · 依据 `slices/p3-plan.md` §2.4、§5.1 末条、§6 浏览器验收点，`slices/p3-a.md`，`slices/copy-drafts-p1-p3.md` B 节（四个标题已批），`specs/engine/boundary.md`（R01 已批；P3 取舍；文案批准）。未提交。

## 0. 结论

- 执行方发起的审批卡在卡头「权限审批 · {标题}」之后显示请求方标记：品牌图标 + 名称（取 `PermissionRequest.requester`）。品牌图标按不透明种子由贡献方清单解析，查不到就只显示名称，不放占位图形。插件标识只进审计，不上屏。
- 标题按请求类别取：平台新增中性类别值 `command | file-write | network | tool | command-input`，在平台映射为已批准的「执行命令」「写入文件」「访问网络」「调用工具」「向运行中的命令发送输入」。执行方自带的 `toolName` 不再当作作答卡标题。
- 动作只有「允许一次」「取消审批」两个：P3-A 已让插件请求只出 allow/call 一个候选，「拒绝本次」自然不出现；本切片用单元与浏览器用例锁住。
- 平台主循环发起的审批卡没有 `requester` 和 `category`，DOM 与样式路径不变（对照用例）。
- 没有新增任何界面文字：卡头「权限审批」、按钮、范围行、提示都是现有文字，五个标题中「执行命令」是沿用，其余四个已获批。

## 1. 改动

| 文件                                                                                      | 内容                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/topos-core/src/protocol/requests.ts`                                            | 新增 `PERMISSION_CATEGORIES` / `PermissionCategory`；`PermissionRequest.category?`                                                                                                                                       |
| `packages/topos-core/src/protocol/version.ts`                                             | 次版本 **9** 的变更史补上 `category`（v9 由 P3-A 引入，尚未进主干，见 §5-1）                                                                                                                                             |
| `packages/topos-core/src/security/types.ts`                                               | `ApprovalSubject.category?`                                                                                                                                                                                              |
| `packages/topos-core/src/security/approval-authorization.ts`                              | `requestOf` 把 `category` 带进请求                                                                                                                                                                                       |
| `packages/topos-plugin-node-api/src/session-input.ts`                                     | `PluginPermissionRequest.category`（必填）；`toolName` 注释改为「进审计，作答卡标题不用它」                                                                                                                              |
| `packages/topos-host/src/plugin-session-permission.ts`                                    | 校验 `category` 属于 `PERMISSION_CATEGORIES`，不合法抛 TypeError、不出卡不入账；把它带进闸门                                                                                                                             |
| `packages/topos-host/src/permission-frame.ts`                                             | 帧白名单加入 `category`                                                                                                                                                                                                  |
| `packages/topos-app/src/features/conversation/model/requests/approval-presentation.ts`    | `PERMISSION_CATEGORY_TITLES`（类别 → 标题）与 `approvalTitle(request)`：有类别且本端认识按类别取，否则沿用 `toolName`                                                                                                    |
| `packages/topos-app/src/features/conversation/ui/requests/ComposerPermissionAnswer.tsx`   | 卡头抽成 `PermissionHeader`：标题走 `approvalTitle`；有 `requester` 时渲染 `data-request-requester` 标记（`BrandIcon fallback={null}` + `data-request-requester-name`）；`data-permission-category` 挂在 header 上供测试 |
| `packages/topos-app/src/features/conversation/ui/requests/composer-permission.module.css` | `.titleWithRequester`（只在有请求方时启用换行，放不下时标记整枚换到下一行再截断名称，不挤压标题）、`.requester`、`.requesterName`；颜色只用 token（`--muted`、`--foreground`、`--radius-pill`），不新增动效              |

测试与夹具：

| 文件                                                                                            | 条数 | 覆盖                                                                                                                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/topos-app/test/features/conversation/ui/requests/permission-requester.test.tsx`（新） | 10   | 有图标：标记在卡头内、一张图、名称来自 requester、插件标识不上屏；无图标：标记内零 img/svg；主循环：无标记、无类别属性、标题仍取工具名；五个类别各有不同的非空标题；五个类别逐个：标题来自类别、不含执行方工具名；动作只有确认与取消、无拒绝本次，点击分别给出 candidate(allow-call) 与 cancel |
| `packages/topos-host/test/permission-frame.test.ts`（追加）                                     | 1    | `category` 原样进帧；无类别的请求没有这一格                                                                                                                                                                                                                                                    |
| `packages/topos-host/test/plugin-session-permission.test.ts`（改）                              | —    | 出卡用例断言 `card.category`；「缺越界、身份或类别」追加非法类别抛 TypeError、零审计                                                                                                                                                                                                           |
| `packages/topos-host/test/session-input-claim.test.ts`（改）                                    | —    | 真实组合根端到端：卡片带 `category`                                                                                                                                                                                                                                                            |
| `packages/topos-core/test/security/approval-user-once.test.ts`（改）                            | —    | 闸门发出的请求带 `category`                                                                                                                                                                                                                                                                    |
| `packages/topos-app/test/p3b-approval-card.{html,fixture.tsx}`（新）                            | —    | 浏览器夹具：真实 `ComposerAnswer → ComposerPermissionAnswer` 链；参数 `scheme`、`icon`、`long`、`category`、`main`                                                                                                                                                                             |
| `tools/p3b-browser.test.mjs`（新）                                                              | 27   | 见 §3                                                                                                                                                                                                                                                                                          |

断言一律落在 `data-*`、元素有无、字段来源与几何上，不断言文案和颜色；import 走 `@/`；平台测试与注释没有任何插件 id、显示名或领域词（夹具用「示例执行方」与 `seed-a`）。

## 2. TDD 记录

- 先改 core / host / app 三层用例：core 3 条红（请求不带类别），host 4 条红（帧、出卡、端到端、非法类别未被拒），app 套件整体红（`PERMISSION_CATEGORY_TITLES` 不存在）。
- 实现后全部转绿：core 12/12，host 30/30，app 10/10。
- 首轮浏览器截图发现：430 宽、超长名字时，请求方标记把标题挤成了四行（标题与标记同在一个不换行的 flex 行里一起收缩）。改为只在有请求方时允许卡头标题行换行，并在浏览器用例里加「标题只占一行」断言（文本节点行盒计数），见 §4 M6。

## 3. 浏览器用例（`tools/p3b-browser.test.mjs`）

矩阵 27 条：亮 / 暗 × 430 / 1100 × 有图标 / 无图标 × 普通 / 超长名字（16）；每档再加一条「最长标题（向运行中的命令发送输入）+ 超长名字 + 减少动态效果」（4）与一条主循环对照（4）；430 亮色下另跑写入文件、访问网络、调用工具三个类别的超长名字（3）。

每条断言：页面无横向溢出；卡头不出卡片；标题只占一行；标记可见、在卡头内、不压住审批模式；有图标时只显示当前主题那一张，无图标时标记内零图形；底部动作只有确认、取消，没有拒绝本次；键盘从卡片根起按 Tab（WebKit 为 Alt+Tab）先到「允许一次」再到「取消审批」，两者获得焦点时有可见焦点，Enter 分别作答 `allowed-once` 与 `cancelled`；减少动态效果下没有运行中的动画；无页面错误。主循环对照条断言没有标记和类别属性。

**结果**：本机直接跑通（不需要沙箱外）：Chromium 27/27、WebKit 27/27。截图在临时目录（`P3B_ARTIFACT_DIR`，缺省 `os.tmpdir()/topos-p3b-<browser>`），未入库。指挥仍可在沙箱外复跑：

```
node --test tools/p3b-browser.test.mjs
P3B_BROWSER=webkit node --test tools/p3b-browser.test.mjs
```

### 与获批初稿 `assets/s03-approval-v3-*.png` 对照

| 初稿要素                                                                       | 实现                                                           | 一致性                                                         |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------- | -------------------------------------------------------------- |
| 卡头「权限审批 · 执行命令」+ 来源标记（图标 + 名称）紧随其后，右侧「标准审批」 | 同                                                             | 一致                                                           |
| 来源标记是带底色的胶囊                                                         | `--muted / 0.4` 底色 + `--radius-pill`；暗色清晰，亮色底色很淡 | 基本一致（初稿虚线框是「新增元素」标注，不是控件边框，未实现） |
| 找不到图标只显示名称（boundary P0-C 裁决）                                     | `fallback={null}`                                              | 一致                                                           |
| 按钮只有「允许一次」「取消审批」                                               | 同                                                             | 一致                                                           |
| 「更改范围」折叠、范围行、拒绝说明、「技术详情与风险来源」                     | 沿用现有 formatter，未改                                       | 一致                                                           |
| 范围行「~/project · sh · 工作区写入」                                          | 实际是「{cwd} · bash/powershell · 工作区写入」                 | 按 P3 取舍「shell 按系统填」，`sh` 是初稿样本                  |
| 窄窗 430                                                                       | 普通名称同行；超长名称时标记整枚换到第二行并截断               | 初稿只画了短名称；长名称行为是本切片补的                       |
| 减少动态效果                                                                   | 卡片本身没有新增动效，减少动态效果下无运行中动画               | 一致                                                           |

## 4. 变异检验（改坏一处 → 跑相关用例 → 记录 → 逐字节还原）

| #   | 改坏处                                                | 变红                       | 哪些红                                                         |
| --- | ----------------------------------------------------- | -------------------------- | -------------------------------------------------------------- |
| M1  | `approvalTitle` 永远取 `toolName`（类别不生效）       | app 5 / 10                 | 五个类别的「标题来自类别」                                     |
| M2  | 无图标时用占位图标（`fallback` 换成盾牌图标）         | app 1 / 10                 | 「品牌图标查不到：只显示名称」                                 |
| M3  | 帧白名单丢掉 `category`                               | host 1 / 30                | 帧透传用例                                                     |
| M4  | `requestOf` 不带 `category`                           | core 3 / 12，host 2 / 30   | 闸门三条；宿主出卡、真实组合根端到端                           |
| M5  | 宿主不校验 `category`                                 | host 1 / 30                | 「缺越界、身份或类别」（非法类别出了卡，等不到结算而超时变红） |
| M6  | 卡头标题行不换行（`.titleWithRequester` 改 `nowrap`） | 浏览器 15 / 27（Chromium） | 所有超长名字条：标题被挤成多行                                 |

M5 是以超时形式变红的：非法类别被放过后真的出了卡、申请一直挂着，用例的 `rejects.toBeInstanceOf(TypeError)` 等不到结果。它能区分对错，只是失败得慢（30 秒）。

还原核对：`grep` 未见残留变异（`&& false`、`fallback={<ShieldWarning`、`nowrap`）；还原后 core 12/12、host 30/30、app 10/10、Chromium 27/27 全绿。

## 5. 取舍与未决（按「全部按推荐推进」执行，逐条记录）

1. **协议次版本不抬号**：`category` 写进 v9 的变更史，没有抬到 10。v9 由 P3-A 在本分支引入，主干仍是 2，两次增补同属一次未发布的增量；单独抬号只会让合并时多一次对齐。合并前若 v9 已先进主干，请指挥把 `category` 改记为「当时最大号 + 1」，同时改 `packages/topos-core/test/protocol/increments.test.ts` 中写死的数字。
2. **插件端口上 `category` 必填，线上帧可选**：插件端口还没有调用方（P3-C/D 未做），必填不破坏任何现有代码，也迫使插件给出类别；线上帧可选，主循环与旧端照旧。宿主对非法类别当场抛错，与缺越界、缺身份同一处理。
3. **本端不认识的类别（来自更新的对端）回落到 `toolName`**，不显示空标题。
4. **已知口子：对话记录里的历史请求行（`RequestCard`）仍显示 `toolName`**，不按类别取标题。本切片范围是作答卡，主循环的历史行外观不变；因此 node-api 注释写明 `toolName` 仍须是已批准文字（与类别标题一致即可），交由 P3-C/D 遵守。
5. **亮色主题下请求方胶囊底色很淡**（`--muted / 0.4`，与命令块同一档）。名称和图标本身清楚，未另加边框或新 token，以免引入未批视觉元素。
6. 「取消审批」= 拒绝本步、模型继续本轮（P3 取舍）：界面答复仍是 `cancelled`，到原生回复的映射在 P3-C/D 做，本切片不涉及。
7. 原生浮窗（plan D10）：P3-A 已记，集成分支已删除任务浮窗，不处理。

## 6. 检查

- vitest（只跑受影响部分）：
  - core：`test/security` 与 `test/protocol`，45 个文件 618 条全绿
  - host：`plugin-session*`、`permission-*`、`session-input-claim`、`approval*`、`gates`、`run-driver*`，13 个文件 65 条全绿
  - app：`test/features/conversation`、`rich-content`、`integration/sandbox-full-access`、`features/security`、`p1a-session-engine-contract`，全绿
  - runtime：`data-scope-session-control` 2 条全绿
- 浏览器：Chromium 27/27、WebKit 27/27（本机）。
- typecheck：core、plugin-node-api、host、app、plugin-external-agent 通过（先跑了一次 `pnpm --filter "@topos/host^..." run build` 生成依赖 dist）。
- lint：改动与新增文件 `eslint --max-warnings=0` 通过，`prettier --check` 通过。
- 插件边界门禁：`platform-neutral-vocabulary`、`platform-plugin-ownership` 各红 1 条，命中仍只有基线已知的 `packages/topos-desktop/src-tauri/src/online-update.rs`（work）与 `packages/topos-host/test/r35-attach-readiness.test.ts`（memory），本切片没有新增命中；`platform-test-tree-isolation` 与 external-agent 两条 domain-bytes 门禁通过。
- `sumi run check`：`PASS check#r20261201165731061-04b2e5 tier=delta`，边界约定已确认；5 条 info 级 `gov/protected-paths` 指向 `control/` 与若干 `package.json`，都不是本切片改动的文件。
