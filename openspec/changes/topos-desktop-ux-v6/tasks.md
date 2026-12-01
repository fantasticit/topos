## R8d 需要用户执行

- 在安全目录生成签名密钥（不要在仓库内生成）：`pnpm --filter topos-desktop exec tauri signer generate -w /安全目录/topos-updater.key`。妥善保存口令及私钥。
- 将私钥文件内容设置为仓库 Actions secret `TAURI_SIGNING_PRIVATE_KEY`，口令设置为 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`；将 `.pub` 文件内容设置为仓库 Actions variable `TAURI_SIGNING_PUBLIC_KEY`。例如：`gh secret set TAURI_SIGNING_PRIVATE_KEY < /安全目录/topos-updater.key`、`gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD`、`gh variable set TAURI_SIGNING_PUBLIC_KEY < /安全目录/topos-updater.key.pub`。
- 发版先核对版本与标签一致，使用原有 desktop-release 工作流。有私钥时四个平台均需产生签名和 updater 元数据；本机签名构建先运行 `node packages/topos-desktop/scripts/updater-release.mjs configure`，再给 `tauri build` 加 `--config .build-stamps/updater.conf.json`。不要提交生成配置。
- 已安装的旧版本没有公钥，仍走普通安装包路径。先手动安装包含公钥的版本，之后才能使用签名更新。v0.0.9 的普通包下载与校验需要指挥在真机联网验收。
- 指挥编译核验 Rust 更新命令、macOS/Windows 系统空闲查询、生命周期交接后安装与失败恢复；分别核对亮暗/窄窗、菜单入口、B 下载目录与校验失败删除、A 验签失败阻断和有运行任务/未保存内容时阻断重启。

## R10c 自动化与模型设置

- [x] 登记已确认边界，复用用户指定 Cindy 对照图；设计方向先记录于 design.md，参照副本及 spec 引用在实施过程中归档。
- [x] 自动化两栏、创建起点、插件设置页；供应商列表/详情与模型开关；模型组模式概览与页内编辑。
- [x] 受影响用例、类型检查、lint 与变异验证；详情见 [R10c 回执](slices/r10c.md)。
- [ ] 指挥在原生窗口复核亮暗、窄窗及真实运行操作。
- [ ] 指挥裁决是否补充项目配置文件机制，以及处理 R10a 既有边界问题与过期依赖构建产物。

### R11c

- [x] 实施前生成 `assets/r11c/draft-{light,dark}.png`，记录 design/spec 与源码依据。
- [x] 实现入口、空态及供应商列表修复，执行受影响检查（见 slices/r11c.md）；原生验收仍待指挥。
- [ ] 指挥合并后原生亮暗/窄窗核对创建、取消、模型配置跳转与排序。

## R12c

- [x] boundary confirm 登记；读取 Cindy 实现与场景 34/37/48 亮暗图，生成事前结构稿并记录 R12 设计。
- [x] 实施现有配置/启用及依赖配置入口、详情信息分组、技能页头与自动化按钮 token/单一空态入口；验收条件归档于 specs/r12c/spec.md。
- [x] 统一连接公开契约及直接连接/断开入口；受外部授权限制的插件明确不可用与下一步，详见 slices/r12c.md。
- [ ] 共享嵌入高度链与真机亮暗/窄窗复核：分别由 R12a 与指挥处理，本片不标验收通过。

## R12c 连接契约续做

- [x] 按用户冻结契约登记边界；实现公开 connection 解析、宿主回调/状态/RPC、取消与关闭、详情表单和列表徽标。
- [x] 13 个连接器/渠道声明与通用连接贡献注册；20 包 typecheck/lint 与受影响行为用例、变异验证完成，回执覆盖更新。
- [x] 按指挥裁决迁移 defineConnection 通用贡献，移除 13 插件的保留 controls；5 文件 50 条边界验收通过，未修改守卫或台账。
- [ ] 外部真实授权、随机端口监听和桌面真机；自动化嵌入高度仍由 R12a 处理。

- fix-small：事前复用 R12d 图片及详情读取约定已记录到 design/spec；实施后验证公开控制接线、固定版本安装与失败重试，真机由指挥汇聚验收。

### hotfix-r16

- [x] 实施前亮暗结构稿与交互约定已记录，参考场景001/002/012/037/039/041/043/092。
- [ ] 四项复现、修复、受影响验证与真机复核，证据见 slices/hotfix-r16.md。
- [x] 可复现缺陷的红绿用例、实现与受影响包检查已记录到 hotfix-r16 回执。
- [ ] 指挥继续核对原生亮暗/窄窗，以及伙伴真机实际解析失败；存量边界门禁3条失败另行处理。
- [x] 104共享搜索：事前结构稿、3条红测、共享实现与27条相关回归；回执追加hotfix-r16第5节，真机页头宽度与焦点待指挥复核。

## 热修：腾讯详情身份

- [x] 界面编码前生成亮暗错误分支初稿与 spec；按用户要求不提交，先后无法由独立提交证明。
- [x] 实现命名空间身份、真实控制链回归与错误态保留摘要；见 slices/fix-tencent-detail.md。
- [x] 完成插件用例 385/385、typecheck/lint、变异验证与 Sumi delta 检查；见 slices/fix-tencent-detail.md。
- [ ] 指挥真机复核亮暗、窄窗、长摘要、键盘与错误重试。

## R25a–R25d · 集成修正与验证状态

### R25a 壁纸实际绘制

- [x] 初稿及壁纸图片层/遮罩分离、可见度说明占位、无壁纸禁用行和移除按钮槽位已落盘，见 slices/r25a.md。
- [x] R25d 将像素回归迁入 `packages/topos-app/test/features/preferences/ui/wallpaper-pixels.browser.test.ts`；本机 Ego 执行共享场景 12/12，故障注入检出 12/12，恢复后 12/12。
- [ ] 标准 Playwright 执行器仍受沙箱权限限制；说明行高度测量及原生窗口验收未完成。

### R25b 删除持续目标

- [x] 按用户裁决删除全部入口、专用插件及仅供其使用的宿主/契约字段；补回 Q1 G02 / Q1-04 撤销裁决，历史记录保留，见 slices/r25b.md。
- [x] 保留普通发送/停止及其他扩展；旧目标文件不读取、不恢复、不迁移、不删除。
- [ ] 原生亮暗、窄窗和键盘路径验收仍按 R25b 回执补齐，不把实现状态当作真机通过。

### R25c audit24 残差

- [x] 按指挥裁决实施指定残差并逐项记录条目、文件与状态，见 slices/r25c.md；U-1 按 R25b 作废，U-12 不做，未修改守卫。
- [x] 已执行受影响包完整用例、typecheck/lint、表面扫描和 Sumi，结果与失败项如实记录，未将受限包标为全通过。
- [ ] 仍需原生亮暗/窄窗验收、新宿主目录复核，以及回执中未通过包的后续验证。

### R25d / R25e 文档与测试资料

- [x] R25 生成脚本未入库；像素回归随应用包运行，见 slices/r25d.md。
- [x] R25d 对历史资料的越界改写已由指挥回退；R25e 仅补回 R25 文档内容并修正四份回执，不改历史条目或引用，不提交。

## R26a · 存储空间用户反馈

- [x] boundary confirm；事前 R26a-S1 PNG、design/spec 就绪（未提交；用户要求）。
- [x] 真实入口重复扫描复现、失败/超时/迟到结果回归及修复。
- [x] 标题、总量、刷新、分项与页面间距实现并对照初稿（代码/DOM 接线；原生视觉待验）。
- [x] 已执行受影响包全部测试命令、typecheck/lint、表面检查和 sumi run check；Vitest 566 条通过，browser 受 EPERM 阻断，详见 slices/r26a.md（不代表全部验收通过）。
- [ ] 原生亮暗与窄窗验收（缺失时如实记录）。

## R26b

- [x] boundary confirm、根因取证、事前 PNG 与 design/spec 已记录（不提交）。
- [x] R26b 实现、相关包普通用例/typecheck/lint、源码表面扫描及回执已记录。
- [ ] R26b 原生亮/暗/窄窗像素与键盘复验、截图实例真实档案读取：当前环境访问受限；详见 slices/r26b.md。

## R26d · audit25 集成残差

- [x] 读取原始 audit25、第一步 boundary confirm，记录事前亮暗 PNG 与设计。
- [x] 公共按钮/chip 同档几何、统一抽屉、目录换行、设置导航与壁纸表面修正。
- [x] 复核 R26a 存储终态，修复其余指定残项和 V-6～V-14；S-10/U-14 按新截图实测记账。
- [x] 全仓同类状态扫描，相关筛选/导航/页签不再改变字重，折叠进度入口悬停不扩宽。
- [x] 八包普通用例 1669 条、typecheck/lint 与表面扫描；目录定位变异可杀且逐字节还原。
- [ ] 浏览器套件解除 EPERM 后重跑 15 条；原生真机验收与现有实例插件资产加载复验。
- [x] 最终冻结的 Sumi 检查已取得 PASS；回执更新后再次冻结复验，结果见 slices/r26d.md。

详见 [R26d 逐项回执](slices/r26d.md)。未提交。

## R26f · 图154

- [x] boundary confirm；事前初稿PNG、可编辑源、design/spec就绪。
- [x] 卡片底栏与网格修正；1280/900浏览器回归用例。
- [x] 已运行普通用例、typecheck/lint、表面扫描与 Sumi 检查，结果及环境限制见 slices/r26f.md。
- [ ] 指挥在沙箱外执行浏览器用例并提供桌面证据。

## R26e · 能力真实生效

- [x] 用户 2026-11-29 确认边界，执行 boundary confirm。
- [x] 事前 R26e-01 v1 PNG 与 spec 就绪，先于实现；用户要求不提交。
- [x] 通用严格工具子集与伙伴独立配置贯通。
- [x] 真实入口隔离/恢复、全局禁用与变异通过；全包检查已执行，环境失败见 [R26e 回执](slices/r26e.md)。
- [ ] R26e：在允许访问的环境复跑 core/host/浏览器受阻用例，补原生亮暗窄窗证据。

- R26g：事前卡片稳定性初稿与 spec 已记录；浏览器逐帧与变异交指挥沙箱外验收。

## R26k

- [x] 2026-11-30 边界确认；事前 UX v1 已先生成 assets/r26k/terminal-v1.png、recovery-v1.png，并写 design.md。
- [x] A/D/B/E 与失败重试实现、真实进程专项验证和三项变异；回执 slices/r26k.md。
- [ ] 全量及 runtime 验收：已运行，沙箱权限与未提交工作区正式回执门禁阻断，详见 slices/r26k.md；不标通过。
- [ ] 指挥沙箱外真实授权回归及原生亮/暗/窄窗证据；不得将初稿或夹具当作真机。

## R26l · 开发终端权限与诊断

- [x] boundary confirm 完成；事前 UX 初稿 T1 v1 与 specs/r26l/spec.md 就绪，无待决事项。
- [x] 修复开发依赖权限、启动自检与失败分类透传。
- [x] 真实权限回归与变异、受影响包全测命令、类型/静态检查及 Sumi 检查已执行，回执 slices/r26l.md。node-api/terminal 全测、三包 typecheck/lint 与 delta 通过；Host 全测受沙箱 EPERM 影响，runtime 回执被未提交工作区门禁阻断，不声称全量通过。
- [ ] 沙箱外原生入口复验（交由指挥，不以自动化替代真机证据）。

## R27a

- [x] 2026-11-30 已记录用户选择并 boundary confirm。
- [x] 实现前保存 T27-1 亮暗 PNG 初稿及 design/spec；无未决范围问题。
- [x] xterm 输入输出、标签栏、resize 与区域状态实现；回执见 slices/r27a.md。
- [x] 包级 32 用例、typecheck/lint/build、表面扫描与变异验证。
- [ ] 浏览器/原生对照验收；沙箱外运行由指挥负责，步骤见 slices/r27a.md。

### R27d · 恢复对话浮层入口

- [x] 边界确认、R24 根因取证，事前 PNG 与 spec 已就绪（assets/r27d/draft.png）。
- [x] 通用图标入口、当前会话打开与关闭归焦、停用/缺席、变异检验；真实轨迹组件集成 3 条通过。
- [x] 应用包 jsdom 570 条、typecheck/lint、静态表面扫描；结果见 slices/r27d.md。
- [ ] 浏览器 17 条被 listen EPERM 阻断，原生窗口访问被工具拒绝；缺少亮暗/窄窗原生证据，Escape 需复验。
- [x] Sumi delta 通过（r20261130115045444-dbf50c）；未将浏览器/原生阻断项标为通过，详见 slices/r27d.md。

## R27h

- [x] 事前亮暗 PNG 与 design/spec 已就绪，边界按用户授权确认。
- [x] 修复、本机定向验证与数据变异，证据见 slices/r27h.md。
- [ ] 指挥沙箱外浏览器基线/变异、原生跨窗验收及原截图60条事件分布核实。

## R27b（2026-11-30）

- [x] 用户确认边界，执行 boundary confirm。
- [x] 事前亮暗 PNG、设计源、design 与 spec 已就绪。
- [x] 逐项实现并对照初稿，偏离理由见 slices/r27b.md。
- [x] 受影响包全用例命令已执行：1680 条非浏览器用例通过，17 条浏览器用例被 EPERM 阻断；typecheck/lint、构建、表面扫描 0 违规及 Sumi delta 通过，逐条回执 slices/r27b.md。
- [ ] 原生亮暗及窄窗验收：当前浏览器启动被沙箱拦截，待取得可运行环境；不得以初稿冒充实现证据。

### R27a 续

- [x] C1 初稿及复制粘贴交互规格先于本次实现就绪（未提交、未审图）。
- [ ] 对照 C1 验证快捷键、原生复制事件、菜单、SIGINT 及系统剪贴板。

## R27c · 更新说明 Markdown（2026-11-30）

- [x] 会话「全部确认」写入五节边界并执行 boundary confirm。
- [x] 实现前完成亮暗初稿 PNG、design 和 spec（assets/r27c 无脚本）。
- [x] 接入消息 Markdown 渲染、安全外链与首行版本去重，接通真实日期和当前版本，固定标题与按钮、中段独立滚动。
- [x] R27c 定向 25 条、应用包全量 Vitest 594 条、三个受影响包 typecheck/lint、表面扫描；四处变异验证并逐字节还原。
- [x] 执行宿主、桌面（含 Rust）和浏览器全部用例；环境阻断及失败计数如实写入 slices/r27c.md，不计为通过。
- [x] 执行 sumi run check，delta 前轮 PASS；回执落盘后再次复核，完整输出路径见 slices/r27c.md。
- [ ] 原生亮暗与窄窗、长代码与空态视觉验收：当前沙箱不能启动浏览器或监听端口，未取得本轮原生截图。

## R27i

- [x] 用户边界已记录，事前初稿及 [spec](specs/r27i/spec.md) 已就绪（2026-11-30）。
- [x] 两行模型菜单与共用菜单、思考配置迁移和智能体措辞。
- [x] 本地用例、参数变异、受影响包检查及 [回执](slices/r27i.md)；Sumi delta 通过。
- [ ] 按用户交接由指挥沙箱外执行 R27i 浏览器正常/几何变异、原有 browser suite 及原生亮暗/窄窗验收。

### R28b

- [x] 沿用用户确认边界，R28 初稿 PNG、设计与规格先于产品修改就绪。
- [x] 已证实缺陷的代码修正、行为回归与五处核心变异检验；详见 slices/r28.md。
- [ ] 第 1/10 项原始异常与第 8 项整组背景真机补证；浏览器几何夹具交指挥运行。
- [ ] 包检查、表面检查及 Sumi；原生真机验收交指挥补证。

### R29b

- [x] 完整读取 R29a，沿用已确认六项边界。
- [x] 实现前保存亮暗 UX 初稿 PNG、可编辑源与 R29 design/spec。
- [x] 六项实现及回归用例，独立评审发现的范围内遗漏已补修。
- [x] 第 4/5/6 项变异检验，逐字节还原后复验。
- [x] 最终独立复审无阻断项、runtime 检查 PASS；沙箱端口阻断的宿主/桥接集成用例仍交指挥复跑，详见 slices/r29.md。
- [ ] 指挥沙箱外浏览器几何和桌面真机复核（非本沙箱通过项）。

## R31

- [x] 用户边界记录并 boundary confirm；事前初稿 R31-01 v1 与 specs/r31/spec.md 已就绪。
- [x] 排序两条失效路径已复现并修正；13 条相关用例通过，三处变异各杀死 1 条用例。
- [ ] 横移根因、几何修正与真实溢出恢复变异仍待沙箱外取证，见 slices/r31.md。
- [ ] 指挥运行 tools/r31-browser.test.mjs 并完成桌面亮暗、窄窗验收；本轮不提交。
