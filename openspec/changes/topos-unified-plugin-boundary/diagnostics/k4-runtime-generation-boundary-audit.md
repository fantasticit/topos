# K4 Runtime generation 边界审计

## 结论

截至 K4-G5，Runtime 内 prompt、command、expert、event/projector、interceptor、tool、run、
input-transform 九个消费面都已有从同一份冻结
`PluginContributionGenerationSnapshot` 一次物化的入口。统一入口不读取 live registry，空
snapshot 返回空闭集，也不回退到旧 kernel。

本轮补齐了此前遗漏的两个动态面：

- prompt `vars` 现在由 prompt generation 捕获的原 record 解析，并在异步调用前、成功后和
  异常后检查 owner、generation 与 record 身份；
- app-action 的 workspace/process command reservation 现在由 command generation 捕获的
  原 record 解析，并使用同一套调用守卫。

Runtime 内仍保留若干接收 live registry 的旧公开函数。它们是尚未迁移组合根的兼容入口，
本轮把 prompt vars 与两种 command reservation 改成“调用时捕获 snapshot，再委托统一
generation 投影”。其余 run/input 等旧函数仍供现有 Host/CLI 使用；统一投影已经覆盖这些
能力，删除旧入口必须等组合根迁移，不属于 Runtime 独立切片。

## 逐面证据

| 消费面                          | 统一入口                                      | 本轮结果                                                             |
| ------------------------------- | --------------------------------------------- | -------------------------------------------------------------------- |
| prompt dirs/flags/origin/vars   | `materializePluginPromptCommandGeneration`    | vars 纳入同一 snapshot；空集、冲突、漂移均 fail-closed               |
| CLI command list/execute        | `materializePluginPromptCommandGeneration`    | 已由 K4-G1 闭合                                                      |
| app-action sources/reservations | `materializePluginPromptCommandGeneration`    | workspace/process reservations 纳入同一 snapshot                     |
| expert/expert package           | `materializePluginExpertGeneration`           | 已由 K4-G2 闭合；声明式 expert-package producer 的缺口另见该切片诊断 |
| event/projector/interceptor     | `materializePluginEventInterceptorGeneration` | 已由 K4-G3 闭合                                                      |
| tool/run/input-transform        | `materializePluginExecutionGeneration`        | 已由 K4-G4 闭合；interceptor 不再从 execution 投影重复暴露           |

## 仍然存在、但不能在 Runtime 内独立删除的旧路

`activation.ts` 的 `runtimeRegistrations` 仍把插件 projector/replay payload 注册到进程全局
Core registry。这条路与统一 generation facade 并存，但当前 Host 仍依赖旧装配顺序；在
Host 改为持有一次 snapshot 并显式传递聚合投影之前直接删除，会让现有回放路径失去
projector。历史 replay materializer 也不属于 K4 的当前 generation 投影范围。

因此 K4-G5 只提供 Host 组合根前置接口 `materializeHostPluginGeneration`：它接收一份已经
捕获的 snapshot，把完全相同的对象交给四个 Runtime facade，并暴露整代 `assertCurrent`。
该接口没有自行捕获 registry、没有 fallback，也尚未接入 Host 运行路径；这避免在 process
能力代理正在修改的文件中制造竞态，同时明确了下一片的唯一输入边界。

## 后续 Wire 顺序

1. Host 在插件激活集合稳定后捕获一次 snapshot，并建立一个
   `HostPluginGenerationProjection`。
2. Host 的 prompt vars/dirs、command source/reservation、expert、event/interceptor、
   tool/run/input 消费点只接收该聚合对象，不再各自捕获 live registry。
3. 完成 Host 迁移并证明旧 generation 不可用后，再删除 `runtimeRegistrations` 的进程全局
   projector 注册和对应兼容入口。
4. CLI 组合根另行迁移；本切片不触碰 CLI。

K4 在两个组合根完成上述 Wire 前仍未完成，本诊断不勾选总任务。
