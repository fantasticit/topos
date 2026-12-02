# 腾讯 SkillHub 详情热修实施回执

日期：2026-11-28。范围：S4 场景 37/43/125 的腾讯目录详情、预览与安装链路，以及 R18 抽屉错误分支；不表示这些场景全部能力已验收。第一步已执行 `boundary confirm openspec/changes/topos-desktop-ux-v6/design.md`，返回「边界约定：已确认」。未提交、未推送、未新增依赖、未修改 lockfile。

## 根因与实施

- 腾讯列表身份来自发布命名空间 `namespace.handle`（兼容 `ownerName`）；详情错误地优先用了顶层账号 `owner.handle`。账号 `u_42bbb65f` 与命名空间 `ake` 并非同一字段语义，预览的一致性校验因此拒绝合法条目。
- 现在腾讯详情身份优先取顶层 `namespace.handle`，账号只提取 `displayName` 到独立的 `publisherName` 展示字段。ClawHub 继续以 `ownerHandle` 为身份，安装凭据及本地来源标识沿用原契约。真实发布者不一致仍在下载之前拒绝。
- 文档核对：指挥提供的 `tencent-api-skills.md`「Skill 详情」「下载 Skill」与 `tencent-api-versions-and-diff.md`「版本列表」只约定 slug，下载可传 version/tag；没有声明 owner/ownerHandle，也没有声明 ClawHub 的 cursor/limit。因此腾讯详情和版本按 slug 请求，下载仅传 slug/version；不向腾讯发送未约定的 ownerHandle。ClawHub 详情、版本、下载保留 ownerHandle 与原分页逻辑。
- 通过同形夹具 `test/fixtures/hub/tencent-namespace-detail.json` 保留实测的账号/命名空间差异和内层 null 字段；样本只用于测试，未进入产品。
- 从 `handleSkillControl` 走列表 → 详情 → 版本 → 预览 → 安装，读取实际安装目录的 SKILL.md 并核对凭据身份、版本与出站参数；两个协议均覆盖。另覆盖真正发布者不一致时不下载、不安装。
- 抽屉错误态：名称、来源继续在固定页头显示，中段显示详情简介或列表已知简介及唯一错误说明，页脚保留重试/授权/取消；没有成功预览不开放安装。未新增颜色或动画。事前图与设计见 [design.md](../design.md) 和 [S4 spec](../specs/s4-skills/spec.md)，设计图源位于 assets/fix-tencent-detail/。按用户要求没有制作独立设计提交。

## 公共接口

插件内公开控制返回的 `HubSkill` 增量增加可选 `publisherName?: string`；`owner` 明确为来源对应的身份字段，腾讯为命名空间，ClawHub 为 ownerHandle。无平台 API、存储布局、依赖和控制方法变更。

## 验证证据

- Red：`pnpm --filter @topos/plugin-skill exec vitest run test/hub.test.ts`，腾讯新链路用例捕获 `dev-god/u_42bbb65f` 与 `dev-god/ake` 不一致。初次 ClawHub 用例的请求次数误写为 5，核对实际链路后改为 4，未改产品逻辑。
- Green：`pnpm --filter @topos/plugin-skill test`，60 个文件、385 个用例全部通过（最终运行 05:12:25）。包含现有抽屉失败、重试与安装入口用例。
- `pnpm --filter @topos/plugin-skill typecheck`：退出码 0。
- `pnpm --filter @topos/plugin-skill lint`：退出码 0；首次发现本次新增分支超复杂度和夹具嵌套三元后，局部拆分并修正。
- 变异：把腾讯顶层 namespace 身份故意改回账号 handle，运行 `vitest run test/hub.test.ts test/hub-real-response.test.ts`，18 条中 1 条失败、17 条通过，失败为腾讯真实控制链身份断言；退出码 1。随后逐字节还原源文件并用 SHA-256 确认，再运行插件全部用例通过。
- `.agents/skills/impeccable/scripts/impeccable detect --json packages/topos-plugin-skill/src/surface/HubDetail.tsx`：返回空问题数组。
- `git diff --check`：退出码 0。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：退出码 0，`PASS check#r20261128131259906-0cd47d tier=delta`，边界已确认；5 条 info 为相对基线的其他路径 control 变更提示，无 next 或阻断项，本片未修改这些路径。

## 未验证项与指挥验收

- 本次外部网络响应使用本地同形样本，没有实测腾讯生产接口下载 ZIP 或线上安装，不将本地控制链测试当作线上验收。
- 需指挥用本次代码在原生桌面打开「编程大神.Skill」：验证作者显示「客叔」、能阅读文件并安装、切换版本不串身份；ClawHub 抽查安装与更新。
- 真机分别检查亮/暗主题、窄窗、长简介、详情失败和包预览失败的已知信息、唯一错误与重试、Esc 关闭及焦点返回；减少动态/减少透明沿用现有实现，尚未现场验证。设计图不是真机截图。
- 无需新增需求裁决。腾讯文档未声明 owner 参数且未承诺同 slug 多命名空间消歧；本轮按文档请求并保留本地身份校验，不猜测未公开参数。
