# K4 执行 generation 投影的 Runtime 边界

## 结论

`@topos/plugin-runtime` 已有工具工厂、运行贡献、运行附件与输入转换的单面物化函数，也已有
owner/generation/原 contribution record 调用期守卫；但此前没有一个入口把这些执行面固定到调用方捕获
的同一份 `PluginContributionGenerationSnapshot`。各组合根分别传 registry 时，类型与 API 都不能阻止
其中一处重新读取 live registry，空 registry 的 `catalogActive: false` 也仍是旧 fallback 信号。

本切片在 Runtime 内建立 `materializePluginExecutionGeneration(snapshot)`：工具工厂、AgentExtension、
run materialize/prepare/attach 与 input transform 只读取该 snapshot 的 frozen registry；空 snapshot 返回
各面的空闭集；tool/run/input-transform 的跨 owner 同 id 在执行任何插件代码前按稳定 owner 顺序拒绝。
现有运行附件的 drain 等待、逆序回收、ready/close 幂等与配置不变量继续复用，不复制第二套生命周期。

## 本切片不能独立完成的 Wire

真实 Host/CLI 纵切必须修改组合根，超出本 Runtime-only 切片：

- Host `run-wiring.ts` 已为主要 tool/run 路径捕获 generation，但 external input 与 run preparation 仍有各自
  的 live registry 入口；
- CLI 已在 turn 起点捕获 generation，但工具、运行物化与附件仍通过多个函数参数分别传递 registry；
- K4 的最终判据要求每次 run/workspace/REPL 只创建一份 execution generation，并让上述消费者全部从该
  对象取值，而不是仅依赖“当前恰好传入的是 snapshot registry”。

后续组合根切片必须直接复用本入口，并以 synthetic catalog 证明 tool/run/input-transform 在 disable 前后的
两份 snapshot 中整代切换；不得另建 Host/CLI adapter，也不得用空结果触发旧 kernel fallback。本切片不改
Host/CLI，因此不能据此宣称 K4 的真实 catalog Wire 已完成，更不能删除旧 boot。
