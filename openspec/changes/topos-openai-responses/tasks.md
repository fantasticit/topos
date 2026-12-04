# 任务

## 切片（同一分支 `feat/openai-responses`，各自独立提交）

- [x] 切片 1：Responses 请求装配与流事件翻译（不接线）
  - `responses-request.ts`、`responses-events.ts`、`usage.ts` 的 `responsesUsageOf` 与线上字段名表；
    chat 非流式解析原样搬到 `chat-response.ts`（`transport.test.ts` 全绿即为证）
  - 用例：`test/model/openai/responses-request.test.ts` 7 条、`responses-events.test.ts` 10 条，
    **事件真的经过 SDK 解析**（假 `fetch` 只回 SSE 字节）。Red：模块不存在，两个文件全部失败；Green：17/17
- [x] 切片 2：接线（`wire-api.ts`、`responses-transport.ts`、`createOpenAITransport` 分派）
  - 用例：`test/model/openai/responses-transport.test.ts` 6 条（假 `fetch` 记录请求地址，不出网）。
    Red：2/6 失败（官方地址、区域子域）；其余 4 条在接线前走 chat 那条路本来就绿，接线后守住不回退。Green：6/6
- [x] 切片 3：加密推理续传（协议次版本 12）
  - 用例：`responses-request.test.ts` +4、`responses-events.test.ts` +3、`test/loop/reasoning-replay.test.ts` 1 条
    （真会话日志，**重新打开日志**后的下一次请求里带回）、`test/protocol/increments.test.ts` 次版本守卫改为 12。
    Red：4/8 失败（回放顺序与 phase、流式与非流式续传状态、往返）；另 4 条是反例守卫（换模型、换线上形状、
    chat 逐字节不变、无续传项时不交出），实现前本来就绿。Green：8/8
- [x] `control/rules/core-modules.json` 登记 OpenAI 传输层源文件与用例（用户已同意，单独提交）
- [ ] 真机验证（用户执行，见下）
- [ ] 切片 4（视真机结果）：Responses 也拒收 `max` 时，在 `topos-model-catalog/src/project.ts` 投影里加有出处的更正

## 变异检验（改坏 → 跑 `test/model/openai/`（切片 3 加 `test/loop/`、`test/session/`）→ 记录 → 逐字节还原，shasum 前后一致）

| #   | 变异                                                  | 红  | 杀死它的用例                                             |
| --- | ----------------------------------------------------- | --- | -------------------------------------------------------- |
| 1   | `responses-request.ts` 去掉 `reasoning` 字段          | 1   | 推理强度有值时才带 reasoning                             |
| 2   | 参数增量改成按 `call_id`、找不到就归给最近开始的调用  | 1   | 两个并行调用交错发送参数增量（单调用用例杀不死，如预期） |
| 3   | completed 时不看有无调用，固定 `end_turn`             | 2   | 单个调用判 tool_use；非流式解析一致                      |
| 4   | `responsesUsageOf` 把命中量加回输入量（当成不含在内） | 2   | 用量四项；非流式解析一致                                 |
| 5   | function_call 带上 `id`                               | 1   | 工具调用写成不带 id 的 function_call                     |
| 6   | `defaultWireApiOf` 恒返回 chat                        | 2   | 官方地址三种调用；区域子域                               |
| 7   | 判定改成「地址含 openai」                             | 1   | 本机地址仍走 chat（`127.0.0.1/openai/v1` 反例）          |
| 8   | `step.ts` 不写 `reasoningReplay`                      | 1   | 推理续传状态的往返                                       |
| 9   | `model-visible.ts` 文字为空时不产出 reasoning 块      | 2   | 往返；回放顺序与 phase                                   |
| 10  | 去掉回放的模型一致性过滤                              | 1   | 换了模型不回放                                           |

## 已验证

- `@topos/core`：`test/model/`、`test/loop/`、`test/session/`、`test/protocol/` 共 117 个文件 1175 条通过；
  `tsc --noEmit` 通过；改动文件 eslint 通过；`pnpm --filter @topos/core build` 通过。
- `@topos/host`：`task-file`、`thinking-snapshot`、`message-segment-frames` 三个相关用例文件通过。
- `@topos/plugin-acceptance`：`platform-neutral-vocabulary`、`platform-test-tree-isolation` 通过。

## 已知口子

- **辅助调用**（标题、下一步建议）写死 `temperature: 0` 与 `maxOutputTokens: 200`，插件的 `completePrompt` 也带
  `temperature: 0`。这些槽位绑在推理模型上时，温度可能被拒、200 个 token 可能被推理吃光而没有正文。走 chat 时同样
  存在，不是本次引入；待真机第 ⑦ 步再定。
- 同一渠道换成**另一个组织**的密钥后，旧会话的加密推理内容可能解不开而 400。没有实测反例，本轮不加「失败后去掉续传
  再试」的自适应逻辑。
- 全量回放让请求体随会话增长（每步约几 KB 加密内容）。
- Azure OpenAI、自建反代与支持 Responses 的第三方网关选不了 Responses；官方接口也无法退回 chat。出现真实反例再加
  隐藏字段（方案 B）。
- 宿主、命令行没有端到端用例：BDD 在边界换掉模型传输层，验不到线上形状。**真机验证是唯一的端到端证据。**
- 本机新开的 worktree 里，`@topos/host` 全量 `tsc` 与 `@topos/cli` 的 `report/collect` 用例因兄弟包未构建
  （`@topos/plugin-runtime`、`@topos/plugin-contract` 解析失败）无法运行，与本次改动无关；推送前全量构建后由
  `pnpm verify:affected` 补跑。
- **回放顺序只按假端点核对**（评审后续）：一次响应里的推理项整体排在消息与调用之前；多条消息项的正文合并为一条、
  phase 取第一项；未给推理强度时不索要加密推理内容，这些步骤没有续传。若真实端点的输出里推理项与工具调用交错，
  回放顺序会与原输出不同。待真机第 ②③⑥ 步核对，出现 400 再改为按原输出顺序回放。
- 端点的失败事件不带说明时，错误正文取端点错误码，再没有则取 `response.failed`，不在本层新编界面文字。

## 真机验证（用户执行；代理不读密钥、不发真实请求）

1. worktree 里 `pnpm install`，按惯例构建并启动桌面开发版（本机需先设
   `SDKROOT=/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk`，再 `pnpm --filter topos-desktop dev`）。
2. 沿用现有 OpenAI 渠道（`https://api.openai.com/v1`），模型选 gpt-6.1-sol，思考档位「高」，发「你好」：应正常回复，无 400。
3. 发一句必然触发工具的请求（如「列出当前工作区根目录的文件，再读其中一个 README 的前十行」）：多步工具往返并正常收尾。
4. 思考档位依次切到低、中、很高、最高各发一句；**「最高」的结果决定切片 4 做不做**。
5. 在进行中的长回复上点停止：应显示为被用户中止，而不是报错。
6. 看用量里的输入、输出、缓存读取：数字合理，第二轮起缓存读取大于 0；如模型支持图片，发一张图问「图里是什么」。
7. 把标题生成或建议槽位绑到同一模型，看是否失败（作为「辅助调用」口子的判据）；只读核对会话日志
   `events-*.jsonl` 里 `assistant.message` 带 `reasoningReplay.items[].encrypted_content`、`reasoningReplay.model`
   等于 gpt-6.1-sol（加密内容不要贴到公开处）。按 `device-evidence-required` 截真机运行图。
