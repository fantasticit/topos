# 任务

- [x] 1 `ToolAttachmentRef.modelVisible`、`ToolContext.imageInput`；`tool.result` 投影把置位的图像附件投成 `blob` 块
- [x] 2 `Read`：`imageInput` 且文件头是 PNG / JPEG / GIF / WebP 时写对象库、返回图像附件；超 5 MiB 拒绝；描述与事实同条件
- [x] 3 `ModelCallRequest.inlineMedia`；循环请求前按定位符取字节（跨步缓存，取不到跳过）
- [x] 4 OpenAI 请求装配：工具结果的图在这批 `tool` 消息之后以一条 `user` 消息的 `image_url` 分片跟上；用户消息的图与正文同条
- [x] 5 组合根接线：`AgentConfig.modelInputModalities`（桌面宿主 `run-driver.ts`、命令行 `settings.ts` → `runtime-run-body.ts`）
- [x] 6 协议次版本 0 → 1；命令行现场脱敏表认 `modelVisible`
- [x] 7 `image_describe` 的 `paths`（1–6）、联系表、按序号拆回；单张不拼
- [x] 8 用例：`topos-core/test/{tools/read-image,model/openai/request-images,integration/read-image-wire}.test.ts`、
      `topos-host/test/read-image-modalities.test.ts`、`topos-cli/test/commands/shared-model.test.ts`、
      `topos-plugin-image-understanding/test/{describe-many,contact-sheet}.test.ts`
- [x] 9 评审修订：历史图总量预算（16 MiB，可调）与估算固定量、413 按溢出处理；签名收紧（PNG 8 字节、
      WebP 两段、GIF 移出），用户消息图同一判据；`run.model.inputModalities` 与按日志重放；
      Read 结果不再声称图已附上；守卫显式放行 `tools/image-read.ts`；`image_describe` 缺省多分片、
      超预算才拼表、解码前 40 MP 上限
