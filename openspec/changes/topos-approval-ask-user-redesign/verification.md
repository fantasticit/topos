# 验证记录

## 设计与实现顺序

用户先确认 S1，再确认补充边框与 Ant Design 选择优先的 S1 v2，之后才进入界面实现。[design.md](design.md) 与 [请求界面规格](specs/request-ui/spec.md) 保留事前方向；`assets/approval-v2-light.png`、`assets/question-v2-light.png` 是设计图片，`assets/implemented-*.png` 是实际组件截图，二者不互相替代。

实际组件截图使用示例数据，覆盖 1200px 审批、提问、多选，暗色提问，430px 审批与提问，以及已答折叠。截图中的命令、材料和收件人只用于展示，没有执行外部操作。

## 独立视觉审查

独立审查形成以下三项修正，均记录为 resolved；最终 ship 结论严格限定这三项，并不代表对全产品或所有状态的无条件认可。

| 审查项                   | 落地结果                                                               |
| ------------------------ | ---------------------------------------------------------------------- |
| 标题层级不清             | 提问固定「请确认」，审批采用「是否允许此操作？」；标题与常规正文分层。 |
| 固定高度裁剪可能切到半行 | 用六行 line-clamp 替代 160px 裁剪，保留展开全文入口。                  |
| 审批操作排列偏离确认稿   | 恢复允许、拒绝、取消的顺序并左对齐。                                   |

真实组件保留边框与 24px 图标列、8px 间距；底部只有等待/返回入口，当前未决队头在对话流内唯一可答。400 项转录窗口保留队头；Ant Design 多选跨页保存；先选择后提交；其他回答默认收起；失败保留输入；完整 command 与实际匹配范围可查看；已答记录折叠且不可重复提交。焦点实际进入当前作答区域根元素，不是外层标题；Enter 不默认批准。

## 命令与证据

以下日志属于本次工作树 `/Users/zhaoxu/Documents/code/topos-worktrees/approval-ask-user-design`。临时日志路径方便本机追溯，不是随仓交付的持久产物。独立代码审查后，七个目标测试文件已复验。

| 验证                                                                       | 结果                                                   | 本机日志                                                                 |
| -------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------ |
| app 请求、权限、选择提交、就地请求、MCP 配置、应用接线、文本可选契约目标集 | 7 文件、78 条通过                                      | `/tmp/topos-request-targeted-final.log`                                  |
| 真实浏览器请求界面测试                                                     | 1 文件、2 条通过；包含窄窗口展开、先选后提交与历史只读 | `/tmp/topos-request-browser.log`                                         |
| core 提问工具单选与多选                                                    | 2 文件、17 条通过                                      | `/tmp/topos-ask-green.log`                                               |
| app 构建                                                                   | Vite 构建成功；有大于 500kB 分包提示                   | `/tmp/topos-request-build.log`                                           |
| app lint、typecheck                                                        | 均退出 0，无诊断                                       | `/tmp/topos-request-lint-final.log`、`/tmp/topos-request-type-final.log` |
| core lint、typecheck                                                       | 均退出 0，无诊断                                       | `/tmp/topos-request-core-lint.log`、`/tmp/topos-request-core-type.log`   |
| tools 测试                                                                 | 正确使用 `@topos/tools` workspace 后 111 条通过        | `/tmp/topos-request-tools-final.log`                                     |

app/core lint 与类型日志只输出命令头，退出状态由执行会话终态核实。最初工具测试从错误 workspace 启动，`/tmp/topos-request-tools-test.log` 为 `Command "vitest" not found`；后续使用正确 workspace 完成重跑，不能将最初日志写成通过。

## 变异检验

故意移除转录显示窗口对未决队头的保留逻辑后，`inline-request.test.tsx` 中「超过显示窗口后队头仍有唯一的作答表单」失败：预期 1 个表单，实际为 0；该文件其余 2 条通过。证据为 `/tmp/topos-request-mutation-window.log`。

执行者在变异前后核对源码 SHA，恢复结果与原始源码一致；恢复后目标集 78 条全部通过。变异日志证明该测试能识别队头丢失，不据此推断其他实现分支也具备同等变异覆盖。

## 验证边界与交付状态

- 早期 app 全量为 371 个文件中 367 个通过、4 个失败，共 2645 条通过、7 条失败，证据为 `/tmp/topos-request-app-all.log`。失败涉及 MCP 配置答复、文本可选契约、多选跨页与窗口队头；对应修正后的目标集已通过，但没有修正后全量通过的证据。
- 测试日志仍有 Ant Design `iconPosition` 弃用提示；构建仍有分包体积提示，二者均未使上述命令失败。
- 截图与浏览器测试不等同于真实外部授权或消息发送验收，也不是打包后桌面端的端到端证明。
- 本记录写入时尚未推送；推送、PR 和最终交付状态由后续真实执行补充，不提前标记完成。
