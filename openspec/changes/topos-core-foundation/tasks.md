## 1. 包骨架

- [x] 1.1 创建 `packages/topos-core`（package.json、tsconfig、vitest、eslint、README），`type: module`
- [x] 1.2 双入口导出：`.`（运行时，Node）与 `./protocol`（零依赖，可被浏览器引入）
- [x] 1.3 依赖黑名单测试：断言 dependencies/peerDependencies 不含 LangChain / Deep Agents / Pi / Claude Agent SDK / Vercel AI SDK
- [x] 1.4 ESLint 规则：`src/` 下除 `src/store/local/` 外禁止 import `node:fs`（强制一切持久化经 store 接缝）

## 2. 协议（Red → Green → Refactor）

- [x] 2.1 Red：帧编解码往返测试（event / request / reply / interrupt / resume 各一例）先失败
- [x] 2.2 Green：实现 `frames.ts` / `events.ts` / `requests.ts` / `codec.ts`
- [x] 2.3 Red：`seq` 单调性与 `resume{fromSeq}` 只补差量的测试
- [x] 2.4 Green：实现序号分配与差量补发
- [x] 2.5 Red：版本协商——收到 `v` 不匹配的帧要给出可读拒绝而非崩溃
- [x] 2.6 Green：实现 `version.ts`
- [x] 2.7 Refactor：确认 `src/protocol/` 无任何 `node:` import（用测试断言）

## 3. 能力接缝注册表

- [x] 3.1 Red：注册一个服务→解析→撤销后解析失败
- [x] 3.2 Green：实现 `registry.ts` 与 disposer
- [x] 3.3 Red：瀑布事件——监听器不调 `next()` 则链条中断；调了则依次委托
- [x] 3.4 Green：实现三域事件分发（session / agent / capability），瀑布与串行两种语义
- [x] 3.5 Refactor：注册表与事件分发拆成独立文件，各自 ≤ 200 行

## 4. 会话日志与投影

- [x] 4.1 Red：`deriveMessages()` 从一段事件流重建模型历史的黄金用例
- [x] 4.2 Green：实现 `log.ts` / `derive.ts`
- [x] 4.3 Red：**「模型可见即已记录」不变量**——构造一个绕过日志直接塞进请求的输入，断言抛错
- [x] 4.4 Green：实现 `assertModelVisibleLogged()`，开发期抛错、生产期降级为 warn + span 标记
- [x] 4.5 Red：fork 一段会话后，子会话能从种子日志重建出与父一致的历史

## 5. 存储接缝（分片式）

- [x] 5.1 Red：`append` 返回的 seq 区间连续、`read(fromSeq)` 只吐该点之后的事件
- [x] 5.2 Green：实现 `EventStore` 接口与本地盘实现（真 append，分片阈值可配）
- [x] 5.3 Red：分片滚动——写满阈值后新开一片，`segments()` 列出全部且 `read` 跨片连续
- [x] 5.4 Green：实现分片滚动与跨片读取
- [x] 5.5 `BlobStore`：spill 与附件的字节存取（本地盘），返回不透明 locator
- [x] 5.6 Refactor：接口与本地实现分离到 `store/types.ts` 与 `store/local/`

## 6. 作用域与目录布局

- [x] 6.1 Red：`workspaceRoot` 解析——先 realpath 再词法规范化；含 `symlink/..` 的 cwd 要解析到进程真实运行目录
- [x] 6.2 Green：实现 `paths.ts`，并导出供后续沙箱阶段复用
- [x] 6.3 Red：跨工作区路径解析必须被拒绝
- [x] 6.4 Green：实现 `home.ts` / `workspace.ts`，建立 `AGENT_HOME` 布局与 `workspace.json` 读写
- [x] 6.5 session 的 cwd 一经确定不可变（类型上只读 + 运行时断言）

## 7. 系统提示词分节

- [x] 7.1 Red：按 order 装配多节、`when` 为假的节不出现在结果中
- [x] 7.2 Green：实现 `section.ts` / `assemble.ts`，从 `prompts/*.md` 读取并解析 frontmatter
- [x] 7.3 Red：装配结果必须落成一条 session event（不落则不变量断言失败）
- [x] 7.4 Green：装配后写日志，并计算 `prompt.hash`
- [x] 7.5 热重载：`watch.ts` 监听 md 变更并失效缓存（开发期启用）
- [x] 7.6 插件贡献的节只能声明 order 区间，越界注册被拒绝

## 8. Wire（本阶段的接线目标）

- [x] 8.1 集成测试：读取一份历史会话 jsonl → 重建模型历史 → 断言与录制的请求一致
- [x] 8.2 `packages/topos-core/README.md`：四层作用域、目录布局、协议帧、如何加一个 seam
- [x] 8.3 在 `pnpm-workspace` 下 `pnpm -F @topos/core test` / `lint` / `typecheck` 全绿
- [x] 8.4 确认本 change **不接线** `apps/backend`、不改默认引擎（留给后续 change）
