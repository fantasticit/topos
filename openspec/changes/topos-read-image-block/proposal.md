# `Read` 直接把图交给多模态主模型；`image_describe` 一次看多张

## Why

现场（`小搭问题分析与改进建议.md` §2.3）：主模型档案是纯文本模型，看图要经
`image_describe` 转给识图模型，**一张图 139 秒**，回来的只是文字描述。交付前逐页核对
渲染图在这条链路上成本极高，模型往往直接跳过。对照组让主模型直接读图，21 次看图合计
不到 1 秒工具时间。

核实下来，这条链路上有两个口子：

1. **主模型就算收图，也看不到图。** `ToolResult.attachments` 的注释写着「第一版不直接
   注入模型的多模态消息」；`user.message` 的附件虽然投影成 `blob` 块，OpenAI 兼容的请求
   装配（`model/openai/request.ts`）却把 `blob` 块原样丢弃（「附件块要先取回内容才能
   发出去，那是宿主的事」）——而没有任何宿主做这件事。主模型档案的 `inputModalities`
   在运行时**一处都没有被读**。
2. **`image_describe` 一次只收一张。** 识图端点一次请求的耗时几乎与张数无关，六页渲染
   图逐张看就是六倍的等待。

## What Changes

- **主模型档案收图时，`Read` 读图片返回图像附件**：字节写进对象库，结果带
  `modelVisible: true` 的附件；`tool.result` 的投影把它投成 `blob` 块；循环在请求前按
  定位符取字节（`ModelCallRequest.inlineMedia`）；请求装配把工具结果里的图放进紧跟在这批
  `tool` 消息之后的一条 `user` 消息的 `image_url` 分片里。纯文本档案下 `Read` 一个字不变。
- **两个组合根把档案的输入模态带进 `AgentConfig.modelInputModalities`**：桌面宿主取这次
  运行选中的档案，命令行取共用档案（临时用 `TOPOS_MODEL` 换模型时不带，按纯文本）。
- **协议次版本 0 → 1**：`tool.result` 附件多 `modelVisible`，`run.model` 多 `inputModalities`。
- **历史图有总量预算**（缺省 16 MiB，从新往旧取）；`run.model` 记下输入模态，重放按日志
  决定内联；413 按上下文溢出处理。只内联 PNG / JPEG / WebP、单张 5 MiB。
- **`image_describe` 入参 `paths: string[]`（1–6）**，兼容只给 `path`；多张时原图按序作多个
  分片、一次请求，合计超预算才退回带序号的联系表，回答按序号拆回；单张请求不变。
- 描述只写现状与动作。

## Impact

- `@topos/core`：`tools/{types,fs-read,image-read,registry}.ts`、`session/model-visible.ts`、
  `model/{types,index}.ts`、`model/openai/request.ts`、`loop/{inline-media,state,step}.ts`、
  `composition/tools.ts`、`protocol/version.ts`。
- `@topos/host`：`run-driver.ts` 一行接线。
- `@topos/cli`：`settings.ts` / `runtime-options.ts` / `runtime-run-body.ts` 接线，
  `report/redact.ts` 认新字段。
- `@topos/plugin-image-understanding`：新依赖 `pngjs`、`jpeg-js`（纯 JS、零原生依赖）。
