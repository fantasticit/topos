# 任务

状态记号：[ ] 未做 / [x] 已做。依赖顺序 A → B → {C, D} → E → F。每片 Red → Green → Refactor → Wire，做变异检验并记录。

- [x] **A 停用集与运行期生效**（无依赖）：`src/state.ts`、`src/enabled-source.ts`；`skill-runtime.materialize` 套快照；`skill-mention` 拒绝已停用；保留名仍含停用名；日志重建用例。
- [x] **B 控制方法**（依赖 A）：`skill.set-enabled`、`skill.state`、`skill.list.enabled`、`skill.remove.remaining` 与停用集清理；清单声明。
- [x] **C 命令行**（依赖 A）：`topos skill list` 停用标记、`disable` / `enable`。
- [ ] **D 页面重排**（依赖 B）：拆分 `standalone.tsx`（≤500 行）；页签、紧凑卡片、头像（自带图标优先，哈希色块）；去掉「+」与垃圾桶。
- [ ] **E 菜单、页脚与删除确认**（依赖 D）：「…」菜单、详情页脚、停用态、删除二次确认、提示条与降级。
- [x] **F 验收**（依赖 A–E）：`@topos/plugin-acceptance` 全量、`@topos/app` / `@topos/plugin-skill` 的 test:browser、覆盖率阈值、Wire grep。

## 缺陷记录（桌面端实测，对照原稿 `assets/skills-v1-detail-states.png`）

- [x] **G 详情弹窗在嵌入模式下样式丢失**：根因是弹窗经 portal 渲染在宿主 `body` 下、不在 `[data-plugin-surface-root]` 之内，而嵌入式构建把 `standalone.css` 的每条规则都收进那个根——`.skill-detail-footer`（间距）、`.skill-reader*`、安装弹窗的提示样式在嵌入模式下一条都不命中，页脚三个按钮于是紧贴。修法：弹窗用的类搬进 `src/surface/skill-dialogs.overlay.css`（不在构建的收根名单里，类名带 `skill-` 命名空间）；弹窗高度上限、内部滚动与水平间距交还宿主 `antd-modal.css`，不再另写 `.ant-modal-body` 的 padding / max-height。这是平台构建层的约定（`tools/vite-embedded-surface.mjs` 的注释与用例），不是技能插件特判；其它插件弹窗走 CSS Module（不在收根名单），不受影响。
- [x] **H 「删除…」去省略号**：详情页脚与「…」菜单统一为 `删除`；二次确认流程不变。原稿 `skills-v1-detail-states.png` 画的是带省略号的版本，保留原图不改，文案以本表与 spec 为准。
- [x] **I 正文相对链接显示「[blocked]」**：Streamdown 默认的 `rehype-harden` 对无法解析为绝对地址的链接采用 `indicator` 策略，在链接文字后追加 ` [blocked]`。改为 `text-only`：保留文字、去掉标记；放行前缀与协议清单不动，被拦截的链接仍然不可跳转。
- [ ] **J 标题被裁、关闭键被裁、页脚贴右缘**：在宿主全局弹窗样式 + 真嵌入产物下，WebKit 与 Chromium 于 1100x800、900x560、560x700 三档窗口均未复现（几何用例覆盖，见 `skill-detail-dialog.browser.test.ts`）；本机没有桌面端截图可比对，无法确认是否为 G 的同一成因，待用户在修复后的包上复核。

## 已知口子

见 design §9。
