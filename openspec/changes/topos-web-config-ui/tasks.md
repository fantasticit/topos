# 任务

## 0. UX 初稿与 spec（本 PR）

- [x] 0.1 读源码核实每项配置的真实语义与优先级（`config.ts` / `route.ts` / `system-proxy.ts` / `validate.ts` /
      `provider-deepseek.ts` / `runtime.ts`）与 `topos-prompt-hygiene-and-web-access` tasks §5 的裁决，写进 design §一
- [x] 0.2 核实可用的平台通用口子：settings surface（`topos-plugin-config-subpage`）、`declares.readiness`
      （`topos-plugin-readiness-status`）、封存描述符 + `absorbsToolCallId`（`@topos/plugin-work` 先例）；
      `transcript-card` 实时卡实例不进日志、不适用（design §1.2）
- [x] 0.3 HTML 初稿 `assets/web-config-v1.1.html` + `.js`，`assets/render-web-config.mjs` 渲染 19 张 PNG（亮 / 暗、窄窗口）
- [x] 0.4 design 内嵌全部图、spec 内嵌关键图并标「初稿待用户确认」
- [x] 0.5 独立评审（提 PR 前）。并入的发现：指路改为「打开『插件』页，在『内置插件』一组中……」（「插件」页签已删）；
      平台「模型」一节照实画出自带保存与生效提示、删掉插件重复的生效说明、写明一页两个保存（Q6）与状态行不随模型保存重算；
      端点说明按渠道分写法；fake-ip 开关对 IP 字面量的作用更正；搜索状态补「服务商不认识」「渠道无密钥」「端点无效分渠道」到十档；
      网络状态补「代理地址无效」到六档；代理口令脱敏；例外表无代理地址时拒收、示例换公网后缀；槽说明缩短、节标题改「搜索服务」；
      卡片补平台模型摘要栏并记下宿主文案过时；结果卡数据来源与失败类别写成 design §3.1；Q1 如实写明绕开 owner-bound 约定；
      补 05a 暗色与 05b 已确认整页；减少动态效果格标为目标形态、非本 change 验收
- [x] 0.6 **用户确认初稿**（2026-10-16，已经用户确认），裁决 design §六 Q1–Q6 已写入；按 Q2 重渲为 v1.1（差异见 design 文件头）

## 1. 配置页（全部在 `packages/topos-plugin-web`）

- [ ] 1.1 状态判定纯函数：搜索十档、网络六档（复用 `deepSeekSearchEndpoint`、`boundModelProfile`、`webSettingsOf`，类型穷举）。Red 先行；
      与宿主「未指定」判据对拍
- [ ] 1.2 control：`web.settings.read` / `web.settings.save`（`mutateSystemConfig`，校验失败整页不落盘，不回传密钥，代理口令脱敏，
      脱敏值未改时保留原值）；`provider-unknown` 的「恢复默认搜索服务」
- [ ] 1.3 核对 control 的 `context.environment` 与运行贡献的 `context.environment` 是否同源；不同源则状态行的「环境变量」档要如实改写
- [ ] 1.4 surface（embedded，`settingsPlacement: plugin`），沿用 `@topos/plugin-document-render` 的 surface 骨架；
      `@topos/app` 零改动
- [ ] 1.5 清单：`controls`、`surfaces`、构建脚本（vite surface 构建）；模型槽 `hint` 缩成「选择用于网页搜索的模型档案。」
      （`package.json` 与 `runtime.ts` `WEB_SEARCH_MODEL_SLOT` 两处同步）
- [ ] 1.6 Wire：两个组合根经发行清单已装本插件；验收包补一条「二级页挂载 + 读写往返」
- [ ] 1.7 变异检验：判档函数改坏一档、保存跳过校验、读取回传密钥字段、代理口令不脱敏，各记红几条

## 2. 就绪自报（#273 已落地，本 change 改读十档枚举）

- [ ] 2.1 `declares.readiness` + control，读 1.1 的同一枚举；`unbound` 不报
- [ ] 2.2 `topos-plugin-readiness-status/tasks.md` 2.2 勾选并指回这里
- [ ] 2.3 变异检验

## 3. 搜索结果卡

- [ ] 3.1 先用例验证前提：`web_search` 的执行在 `TOOLS_POST_EXECUTE` 拦截器 `next()` 的异步上下文里（design §3.1）；
      不成立则换方案（不退而解析正文）并写进 design
- [ ] 3.2 `WebError` 加插件私有 `reason`；描述符纯函数：成功 / 空 / 截断 / 失败（按 `reason` 的面向用户句子表）/ 取消
- [ ] 3.3 运行拦截器挂 `TOOLS_POST_EXECUTE`（清单 `interceptors` 声明），`AsyncLocalStorage` 侧通道取结构化结果，写封存事件 + 发实时帧；
      侧通道无数据或写失败保留原工具卡
- [ ] 3.4 用例：吸收只对本插件、本运行；回放只读封存描述符；与上下文插件溢出策略并存时仍正确
- [ ] 3.5 变异检验：去掉 `absorbsToolCallId`、失败分支落成功、描述符混入错误码、「回包无法识别」落成空，各记红几条

## 3b. 搜索经代理（裁决 Q2）

- [ ] 3b.1 服务商改用插件内 `routedHttp`：复用 `route.ts` `routeFor` 与 `fetch.ts` `wireTarget`，不复制选路与地址校验
- [ ] 3b.2 用例：经代理 / 例外表直连 / 私网端点被拒 / 直连钉 IP
- [ ] 3b.3 变异检验

## 4. 对照验收

- [ ] 4.1 实现截图（标「实现验收」）逐屏对照 S-WEB-01 ～ 08，记录偏差与原因；亮 / 暗、430 宽、键盘 Tab 顺序。
      **豁免**：S-WEB-08a「减少动态效果」一格是平台过程卡的目标形态，不在本 change 验收；S-WEB-01「未指定模型」那句宿主文案

## 已知口子

- 执行期间 `web_search` 的通用工具行没有摘要（清单摘要规格只取顶层字符串字段，`queries` 是数组）
- 平台「模型」一节保存后，插件 surface 的状态行不自动重算（没有跨节通知口子），重新进入页面才重算
- 平台 `ProcessShell` 的运动与 `ux-design-principles` §3 有差距（收放同时长、减少动态效果下箭头不换字形），平台侧另立项
- 宿主「未指定模型」文案「请在本卡片中选择」已过时（模型选择在二级页），平台侧另修
- `rules/user-facing-copy.md` 里「插件」页下有同名「插件」页签的说法已过时（`AppPanes.tsx` 已删该页签），规则另修
- 初稿未单独画「首次读取中」与「配置文件写入失败」两态，文字约定见 design §四
