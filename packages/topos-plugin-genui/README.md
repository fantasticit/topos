# @topos/plugin-genui

Topos 原生生成式界面插件：模型提供受约束的 JSON，桌面端呈现可交互表单、测验和数据视图。参考 [dsh-genui 的设计思路](https://github.com/omdsh-dev/dsh-genui/blob/main/README.zh-CN.md)，当前为独立实现，未复制其代码或文案，也不依赖 DSH 运行环境。

## 使用入口

- 回答中输出 `topos-ui` 围栏，在正文原位置显示界面；`dsh-ui` 是同一受限格式的兼容语言别名，不表示支持上游所有组件。
- 调用 `genui_render`，参数为 `{document: 界面文档}`，成功结果保存完整 JSON；工具详情与会话侧栏显示同一描述。
- 侧栏从原会话日志读取最近 **20 份成功工具结果**，不包含仅出现在回答围栏中的界面；不另建一份模型历史。
- CLI 等没有桌面 UI 的宿主保留 JSON 输出，不宣称已经显示交互控件。

工具完成通知不是持久化完成保证：即使收到 `run.finished`，中止的并行批次也可能尚未写完结果。
工具详情和侧栏以日志中的调用/结果配对为准；仍有 pending 调用时，从 250 ms 开始指数退避补读，间隔上限为 8 s。
配对结果出现后停止定时补读，失败结果不渲染可操作表单；卸载时清除定时器、取消订阅并忽略迟到响应。
如果读取正常但结果永不落账，界面挂载期间仍会每 8 s 检查，不会把固定等待时间当成成功或失败结论；读取出错时显示错误，可重新打开界面重试。

以下围栏可直接用于桌面对话；传给工具时，将同一 JSON 放入 `document` 参数：

````markdown
```topos-ui
{
  "version": 1,
  "title": "安排下一步",
  "items": [
    { "type": "text", "content": "选择希望优先讨论的内容。" },
    {
      "type": "select",
      "id": "focus",
      "label": "讨论重点",
      "options": ["需求说明", "实施步骤", "验收条件"]
    },
    { "type": "textarea", "id": "notes", "label": "补充说明" },
    { "type": "button", "label": "提交选择", "action": "请根据所选重点和补充说明继续讨论。" }
  ]
}
```
````

## 支持的组件

| 类别       | `type` 与主要字段                                                                                                                                   |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 布局       | `row`、`col`、`grid`、`card`：`items`，可选 `title/gap/cols`                                                                                        |
| 文本与指标 | `text(content,size?)`、`badge(label)`、`stat(label,value,delta?)`、`progress(label,value)`、`divider`                                               |
| 数据       | `table(columns,rows)`；`chart(kind,data)`，kind 为 `bars/line/donut`，data 为 `{label,value}[]`                                                     |
| 表单       | `input/textarea(id,label,value?)`、`select(id,label,options,value?)`、`checkbox/switch(id,label,checked?)`、`slider(id,label,min,max,step?,value?)` |
| 操作       | `button(label,action?)`；无 action 的按钮不可提交                                                                                                   |
| 自测与分组 | `quiz(question,options,explanation?)`、`tabs(tabs:[{label,items}])`、`accordion(title,items)`                                                       |
| 代码       | `code(code,lang?)`，仅显示文本，不执行                                                                                                              |

`quiz.options` 每项为 `{label,correct,feedback?}`，必须且只能有一个正确选项。
完整字段与校验分别见 [types.ts](src/types.ts)、[schema-fields.ts](src/schema-fields.ts)、[schema-invariants.ts](src/schema-invariants.ts)。未列出的字段不会透传给 DOM。

## 本地交互与提交

选择、表格排序、测验判分、标签切换和展开折叠都在本地完成，不请求模型。
点击带 action 的按钮，或在单行输入按 Enter、多行输入按 Ctrl/Command+Enter，才提交当前字段。
键盘提交只复用当前输入所在卡片、页签或展开区域内可见且可用的模型动作按钮；不触发隐藏页签、收起区域、测验判分或表格排序按钮。当前区域没有可用提交按钮时，不发送请求。

提交经过本插件控制方法验证工作区、会话、能力开关、文档与字段值，然后通过宿主通用 `agentHost.submitToSession(workspaceId, sessionId, text, sandboxMode, modelProfileId?)`，以 `read-only` 模式进入原会话。
目标工作区随排队输入保留；恢复和执行前验证会话归属，不使用当前选中工作区，也不会把同名的其他工作区会话当作原会话。旧宿主没有这个端口时明确不可提交，不回退到仅携带 sessionId 的旧入口。
记录的普通用户消息为 `{kind:"genui.action",action,values}`。它不是自动执行脚本，也不授予写入、联网或其他操作权限。
“已提交”只表示宿主接收请求，后续回答和执行结果仍在原会话展示；请求处理中阻止重复提交，失败可重试。
流式期间禁用交互；缺少真实会话或浏览器提交服务时仍可编辑并进行本地操作，但禁用发送并说明不可提交的原因。若服务存在而旧宿主缺少带工作区的提交端口，请求明确失败，不能宣称提交成功。

表单与本地交互状态仅缓存在当前 UI 运行环境的内存中，按工作区、会话与文档身份区分，容量为 50 份。
不会写入 localStorage；刷新、重启或缓存淘汰后不保证恢复。用户显式提交的字段值则会作为会话消息保存，不能将这种缓存策略误解为提交后不留记录。

## 格式与安全边界

- 文档为 `{version?:1,title?,items:[...]}`；最大 65,536 字符的 JSON，不是 65,536 字节；最多 200 个组件、8 层嵌套。
- 未知字段、组件、非有限数、循环对象、getter、函数和原型污染键不进入渲染数据。字符串通常最多 8,192 字符，标签最多 256；可提交文本字段最多 4,096 字符。
- 输入 id 全文档唯一，以英文字母开头，后续仅字母、数字、下划线或连字符，最长 64 字符。明显凭据类 id/标签被拒绝；不支持密码、令牌或密钥采集，也不声称可以识别所有语义上的敏感信息。
- 表格最多 20 列、200 行，每行宽度一致；基础数据图最多 100 项，环形数据不能为负；选择项最多 50 项且不重复。
- 不支持 HTML、脚本、远程图片/音视频/资源、任意 URL 动作、3D、完整 ECharts、自定义函数绘图或成就系统。
- 非法描述显示错误或源码；停用、撤销或缺席时保留普通围栏和工具文本。插件代码本身与宿主同权限，这些数据约束不是恶意插件沙箱。

## 包边界与验证

本包拥有 schema、工具、提示词、控制、日志读取投影与 UI；通过 `markdown.fence`、`transcript.tool`、`transcript.aside` 等公开入口接入。
Node 定义与独立入口共用同一实现；官方目录只负责聚合，不把插件算法放入 core、host、App 或 CLI。
本变更也修复了 host 的通用作用域提交契约：加入显式工作区端口及队列归属校验，而不是 GenUI 专用分支；App/SDK 新增的围栏同样是通用注册能力。
设计及待验证项见 [OpenSpec change](../../openspec/changes/topos-plugin-genui/design.md)。

```bash
# 仓库根目录执行
pnpm --filter @topos/plugin-genui typecheck
pnpm --filter @topos/plugin-genui lint
pnpm --filter @topos/plugin-genui test
pnpm --filter @topos/plugin-genui build
```

独立发行还须验证最终 Node 入口、UI bundle、官方目录装载以及能力关闭/撤销。开发服务器显示成功不能替代这些验证。
