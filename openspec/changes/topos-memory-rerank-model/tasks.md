# 任务与验证

- [x] 初稿图片与设计提交：ea435a2d4，主题校正 08c95a252，均早于界面清单实现。
- [x] 可选重排槽、用途/文本模态筛选与 owner 隔离行为测试。
- [x] 插件协议适配、预算前排序、运行取消、失败回退及真实注入接线。
- [x] 定向测试、类型检查、lint、变异检验及 Sumi。
- [x] 通用配置组件亮暗与窄窗对照、独立 review。

## 验证证据（2026-11-02）

- `pnpm --filter @topos/plugin-memory test`：50 文件、356 条全部通过。
- plugin-runtime：owner-auxiliary-model-access 与 agent-contributions，2 文件、56 条通过。
- plugin-node-api：model-binding-access，9 条通过；新增 bind 缺失时先红，后绿。
- plugin-acceptance：memory-model-binding-access、plugin-cross-package-boundary、memory-platform-domain-bytes，3 文件、27 条通过。
- 三个改动包 typecheck 通过；9 个相关包构建通过，后续最终源码再编译通过。
- 改动源码与测试 ESLint 零错误；Prettier、git diff --check 通过。
- Sumi `run check`：PASS check#r20261102072907208-19787a；manifest 变更仅提示受保护路径信息。
- 变异：将 register.ts 的 `reranker: memory.reranker` 改为 undefined；真实 wire 用例 1 条失败（预期请求 1 次，实际 0 次）。finally 按原始字节还原，SHA-256 一致；恢复后 5 文件 24 条通过。
- 独立 reviewer 未发现功能级阻塞项；其提出的旧架构文档冲突已同步原裁决段落。

## 界面对照

复用实际 PluginModelSection、ModelSlot 和本次 manifest，在浏览器夹具中渲染；新增选择器位于语义检索与整理之间，无自定义布局实现。与初稿一致，使用既有选择器占位文字、提示和保存状态。

![亮色实现](assets/implementation-light.png)
![暗色实现](assets/implementation-dark.png)
![窄窗实现](assets/implementation-narrow.png)

本次有 manifest 驱动的界面影响，没有修改 app/ui 源码、插件 css/tsx 或 surface 目录，未触及真机证据门禁列出的界面路径。以上是浏览器组件验收，未做桌面原生窗口验收。远端服务通过替身验证协议，未使用真实服务商凭据发起付费请求。
