# 验证记录 · 2026-09-15

## 行为证据

- 适配器实现前测试因模块缺失失败，之后首批 16 条通过。
- 独立审查发现恢复计量与 CLI 自发取消两个边界；新增 4 条测试先红，修改后 20 条通过。
- 本机 CLI 出现文档示例未列出的工具 ERROR 步骤，新增测试先红，补齐后适配器与事件层 26 条通过。
- 桌面两条接线测试通过：无主模型 @Antigravity、与 Codex 共享可见历史、恢复同一会话、文件发布；旧 Gemini 档案显式配置后的回归仍通过。
- CLI 参数与两提供方接线共 25 条通过。
- 外部代理前端 97 条通过；输入框、转录、工作流与模块边界另 27 条通过。最后增加的 ERROR 日志用例 2 条通过。
- 门禁映射 111 条通过。
- 扩大插件验证时 170 条通过、5 条失败。失败全部来自已有 node/cli-paths.test.ts 的 POSIX 路径假设；将被测文件临时还原到 origin/main 后复现完全相同的 5 条失败，再逐字节还原本任务文件。Windows 实际程序发现测试通过。不以修改断言或切换 WSL 规避这项基线。

## 变异检验

- 将成功判定里的 `exit.code === 0` 改成恒真，bad-exit 用例变红，1 失败 / 19 通过。随后逐字节还原，SHA-256 一致。
- 将恢复 Antigravity 档案的命令改为 provider 字符串，恢复档案的行为用例必须失败；随后逐字节还原并核对 SHA-256。

## 真实 CLI

- 本机已有 agy 1.2.3，位于 Windows 官方用户安装目录；程序发现、--version、--help 可执行，兼容检测返回认证未知，不冒称已登录。
- 无界面单轮返回 SUCCESS 和 AGY_OK。
- 经本任务真实 Node ProcessSupervisor 与 createAntigravityAdapter 首轮返回 SUCCESS 和记忆 token。
- 直接指定相同 conversation_id 恢复，成功返回原 token，验证 CLI 历史保留。
- 使用实际适配器、gemini-3.8-flash-low 与明确绝对输出路径，write_to_file 的 ACTIVE/DONE 均被读取，整轮 SUCCESS，文件内容与预期 token 一致，文件路径进入 ProviderPresentation 的 files 集合。
- 两次使用默认模型的文件验证分别在验证脚本 90 秒 / 180 秒时被 abort，期间出现工具 ERROR 与后续读取；未据此认定适配器失败，也不声称默认模型的该文件任务已成功。未更改用户默认模型。

## 界面与范围

设计提交先于界面代码；真实组件亮暗截图已归档，430px 无横向溢出。既有用户配置通过恢复按钮加入 Antigravity，旧 Gemini 配置及任务身份保留。

本次支持外部任务 @ 与 Topos CLI，不扩展团队本机提供方目录。适配器拒绝不能强制映射的受限 access；不把 plan 提示词模式当只读沙箱。默认采用 CLI 自己的模型设置与请求时限。

## 图标补齐 v2

根因为共享表中的 antigravity 资源为空。采用官方原始 PNG（540 × 540，71,914 字节），仅做 Base64 编码，未重绘或改变配色。资源说明随应用分发。配置、菜单、对话三个消费者共用。

先运行新增用例确认失败，补资源后图标、配置页、收件人流程共 10 条通过；恢复空资源变异使新增用例失败，逐字节恢复并核对 SHA-256 后重新通过。ESLint 与 Prettier 通过。运行中的网页资源已更新。

真实浏览器：1100px 亮色与 430px 暗色均完成 PNG decode，naturalWidth/naturalHeight 为 540，src 为内嵌 data URI，无横向溢出。

![v2 亮色实现](assets/icon-implementation-light-v2.png)
![v2 暗色实现](assets/icon-implementation-dark-v2.png)

## 摘要修复 v3

原评审问题：原生工具名与参数直接进入通用摘要，导致正文或目录被选成标题。两处协议解释现映射到 Bash/Read/Write/Edit/Grep/Glob，提供 command/path/file_path/pattern 等语义字段。原始参数位于 providerInput，原始观察不变；缺少目标不拿正文兜底。

初始 app 7 条、插件 4 条用例全部失败后实施；修复后全部通过，再补 4 条搜索工具覆盖。已有执行详情、转录及工具过程回归通过。

变异：把 CommandLine 映射成 Cwd；app 2 条失败，插件 1 条失败。两份文件逐字节还原，SHA-256 均为 9a13a8fb1faf22a211916b03f7bfa38d11b18e5a907e765d16a30fc1eaf81e39。

独立复审测试 61 条及 20 种映射矩阵通过（后续补充的 4 条搜索用例不计入该次数字）。浏览器使用真实 ProcessCard、ExecutionLogTimeline 组件，显示 src/answer.ts 与 pnpm test，1000px 亮色及 430px 暗色均无页面异常、无横向溢出；临时预览夹具已清理。没有更改已存储投影帧或执行权限。

![v3 亮色实现](assets/summary-implementation-light-v3.png)
![v3 暗色实现](assets/summary-implementation-dark-v3.png)
