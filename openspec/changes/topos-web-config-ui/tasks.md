# 任务

## 0. UX 初稿与 spec（本提交）

- [x] 0.1 读源码核实每项配置的真实语义与优先级（`config.ts` / `route.ts` / `system-proxy.ts` / `validate.ts` /
      `provider-deepseek.ts` / `runtime.ts`）与 `topos-prompt-hygiene-and-web-access` tasks §5 的裁决，写进 design §一
- [x] 0.2 核实可用的平台通用口子：settings surface（`topos-plugin-config-subpage`）、`declares.readiness`
      （`topos-plugin-readiness-status`）、封存描述符 + `absorbsToolCallId`（`@topos/plugin-work` 先例）；
      `transcript-card` 实时卡实例不进日志、不适用（design §1.2）
- [x] 0.3 HTML 初稿 `assets/web-config-v1.html` + `.js`，`assets/render-web-config.mjs` 渲染 16 张 PNG（亮 / 暗、窄窗口）
- [x] 0.4 design 内嵌全部图、spec 标「初稿待用户确认」
- [ ] 0.5 **用户确认初稿**，并裁决 design §六 Q1–Q5。确认前不做下面任何一项

## 1. 配置页（确认后；全部在 `packages/topos-plugin-web`）

- [ ] 1.1 状态判定纯函数：搜索七档、网络五档（复用 `deepSeekSearchEndpoint` 与 `webSettingsOf`，类型穷举）。Red 先行
- [ ] 1.2 control：`web.settings.read` / `web.settings.save`（`mutateSystemConfig`，校验失败整页不落盘，不回传密钥）
- [ ] 1.3 核对 control 的 `context.environment` 与运行贡献的 `context.environment` 是否同源；不同源则状态行的「环境变量」档要如实改写
- [ ] 1.4 surface（embedded，`settingsPlacement: plugin`），沿用 `@topos/plugin-document-render` 的 surface 骨架；
      `@topos/app` 零改动
- [ ] 1.5 清单：`controls`、`surfaces`、构建脚本（vite surface 构建）
- [ ] 1.6 Wire：两个组合根经发行清单已装本插件；验收包补一条「二级页挂载 + 读写往返」
- [ ] 1.7 变异检验：判档函数改坏一档、保存跳过校验、读取回传密钥字段，各记红几条

## 2. 就绪自报（确认后）

- [ ] 2.1 `declares.readiness` + control，读 1.1 的同一枚举；`unbound` 不报
- [ ] 2.2 `topos-plugin-readiness-status/tasks.md` 2.2 勾选并指回这里
- [ ] 2.3 变异检验

## 3. 搜索结果卡（确认后）

- [ ] 3.1 描述符纯函数：成功 / 空 / 截断 / 失败（按错误类别的面向用户句子表）/ 取消
- [ ] 3.2 运行拦截器挂 `TOOLS_POST_EXECUTE`（清单 `interceptors` 声明），写封存事件 + 发实时帧；写失败保留原工具卡
- [ ] 3.3 用例：吸收只对本插件、本运行；回放只读封存描述符
- [ ] 3.4 变异检验：去掉 `absorbsToolCallId`、失败分支落成功、描述符混入错误码，各记红几条

## 4. 对照验收（确认后）

- [ ] 4.1 实现截图（标「实现验收」）逐屏对照 S-WEB-01 ～ 08，记录偏差与原因；亮 / 暗、430 宽、键盘 Tab 顺序

## 已知口子

- 搜索请求不经代理（design §1.1、Q2），本 change 不改行为，只在界面如实说明
- 执行期间 `web_search` 的通用工具行没有摘要（清单摘要规格只取顶层字符串字段，`queries` 是数组）
- 平台 `ProcessShell` 的运动与 `ux-design-principles` §3 有差距（收放同时长、减少动态效果下箭头不换字形），平台侧另立项
- 初稿未单独画「首次读取中」与「配置文件写入失败」两态，文字约定见 design §四
