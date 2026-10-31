# 设计：插件入口并发 import

## 1. 串行的原因（现状结论）

`activateCandidates` 的循环是：

```text
for manifest of graph.ordered:      # resolvePluginGraph 的拓扑序（同层按 id 字典序）
  必需依赖没激活 → unavailable，跳过（不 import）
  module = await candidate.load()   # import 入口
  activatePlugin(...)               # activate() + 声明对账 + 发布到注册表
```

逐项核对，串行在四件事上各有没有必要：

| 阶段          | 有没有顺序要求                                                                               | 依据                                                                                                                                                                                                                       |
| ------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| import 入口   | **没有**语义上的要求。唯一可观察的差别：必需依赖失败时依赖方从不 import                      | 插件入口的模块求值不得有实例副作用：`topos-unified-plugin-boundary` design §8「一次 `activate()` 就是该 generation 的实例边界，插件在激活闭包里创建唯一的惰性运行时」，§6.3「bundled 插件不得把下层 context 存入模块全局」 |
| manifest 校验 | 早已在循环之前一次做完（协议协商、原生能力、依赖图）                                         | `candidate-pipeline.ts` 前半段                                                                                                                                                                                             |
| `activate()`  | **有**。可选依赖存在时提供方先激活（槽物化用例），注册表登记顺序就是激活顺序，回收按激活逆序 | design §8「提供方先启后停，按依赖逆序释放」、§16「依赖停用：消费方先 draining，再按逆拓扑停用」                                                                                                                            |
| 贡献物化      | 跟随注册表顺序，由激活顺序决定                                                               | 同上                                                                                                                                                                                                                       |

结论：**import 串行只是写法，激活串行是语义。** 本 change 只把前者拆开。

## 2. 推翻或细化的既有裁决

没有推翻任何一条。细化的是 `topos-unified-plugin-boundary` design §8 的「通用运行时负责：依赖拓扑」
与 §16「插件依赖图来自清单」：

> 原文（§8）：「`@topos/plugin-work` 在清单声明 `providedSlots`；team、subagent、workflow、
> external-agent 在清单声明依赖与 `consumedSlots`，激活时向该槽贡献。通用运行时负责：依赖拓扑；……
> 提供方停用前先停消费方；disposer 逆序执行。」

细化为：**拓扑序约束的是 `activate()` 与停用；入口模块的 import 可以并发，只受必需依赖约束。**

同时关闭 `topos-portable-startup/tasks.md`「没做的」中「插件并行 import」一项（懒激活仍未做）。

## 3. 调度规则

`schedulePluginImports(ordered, sources, limit)` 为 `graph.ordered` 里每个插件返回一个永不拒绝的
promise，结果是 `loaded | failed | skipped`。

1. **边**：只有 `capability.dependencies` 中 `required: true` 的目标。`ordered` 是拓扑序，在场的必需依赖
   必然排在依赖方前面，所以等待只指向前面，构不成环，调度不会自锁。必需依赖**不在前面**只可能是它已被
   依赖图剔除。因重复 id、缺席、版本不符被剔除时，`resolvePluginGraph` 会把依赖方一并传递剔除；依赖环
   成员却不向环外消费方传递（传递闭包在环检测之前做），消费方仍留在 `ordered` 里。所以实际会遇到的是
   依赖环，这时依赖方直接 `skipped`，不 import。
   `capability.requires` **不构成边**：`resolvePluginGraph` 的拓扑序只按 `dependencies` 建边，激活循环
   也只按必需依赖拦截，串行时 `requires` 在启动管线里既不排序也不拦截（它只参与启用级联，
   `plugin-enablement.ts`）。早先的写法把它并进等待边，结果是目标字典序排在前面就等、排在后面就不等，
   等不等随 id 而变（评审修订，见 tasks.md）。
2. **可选依赖不构成边。** 理由：可选依赖缺席或失败时消费方照样 import、照样激活，在 import 阶段等它
   换不来任何正确性，只会把本可以并发的两次 import 串起来。它对**激活**顺序的约束仍然有效——激活
   循环按 `graph.ordered` 走，而 `resolvePluginGraph` 的拓扑序本来就把在场的可选依赖算作边。
3. **依赖方等被依赖方 import 落定后才开始**（逐插件等待自己的边，不等整层最慢的那个；这是分层的
   细化，保证的不变式相同）。
4. **必需依赖 import 失败、被跳过或不在 `ordered` 前面时，依赖方不 import**，结果为 `skipped`。这三种
   情况下串行实现都在激活循环的依赖判定处跳过、从不 `load()`，这里与之一致；用例覆盖了 import 失败与
   依赖环两种（`candidate-pipeline-import.test.ts`）。被依赖方 import 成功、`activate()` 失败是唯一
   不一致的情况，见 §6。
5. **并发上限 4**：`boundedPool`，等待依赖时不占名额，因此不会因名额被占而互等。

## 4. 激活与归并

激活循环保持原样，只把 `await candidate.load()` 换成等调度器给出的结果，失败时抛出原错误，于是
`failed` outcome、`PLUGIN_LOAD_FAILED`、`failActivation` 回调与串行时逐字相同。由于循环按
`graph.ordered` 逐个 `await`，**无论 import 以什么顺序完成**，激活、注册表、诊断顺序都与串行时一致。

管线返回前 `await` 全部 import 结果：被依赖方 `activate()` 失败时，依赖方的 import 可能已经发出（见 §6），
不让它的模块求值拖到管线返回之后。

## 5. 并发上限取 4 的理由

- Node 22 的 ESM 加载器经 libuv 线程池异步读源码，线程池缺省 4 条线程（`UV_THREADPOOL_SIZE`）。
  并发入口超过 4 时，多出来的读请求只在线程池前排队；同时在途的模块图越多，中间状态越多。
- Windows 上 Defender 对每次打开文件做扫描，更多并发打开会互相抢扫描器，有 I/O 风暴的风险。
- 实测（verification.md §2）：上限 4 不慢于不设上限。

## 6. 风险

- **依赖方的入口模块可能被求值，而它最终不激活**：在必需依赖这一侧，§3 第 4 条已让 import 失败、被跳过、
  被依赖图剔除三种情况都不 import，剩下的是被依赖方 import 成功、`activate()` 失败（用例
  「被依赖方 activate() 失败时……」覆盖）。这是按必需依赖可能的落定情况（import 成功、失败、被跳过、
  没有候选入口、不在 `ordered` 前面）逐项推出来的，不是形式证明；
  可选依赖与 `requires` 本来就不拦截激活，不属于这一类。outcome 不变（`unavailable`），`activate()`
  不会被调用。依赖插件入口无实例副作用这一条（§1 引用的
  §8、§6.3），这是可接受的；若某插件违反它，后果与串行时启用它一样，不会更坏。
- **收益依赖 Node 版本**：见 proposal。发行包一旦升到 Node 24，本改动成为无收益的复杂度，届时应
  重新评估是否回退。
- **模块求值交错**：两个插件共享的依赖模块由 Node 的模块表去重，同一模块不会被求值两次；顶层
  `await` 的插件会与其他插件交错求值。对内置插件源码（`topos-plugin-*`、`topos-connector-*`、
  `topos-assistant-channel-*` 的 `src`，不含 surface）grep 顶层 `await`、`process.on(`、`globalThis.x =`：
  只命中 `Symbol.for(...)` 常量与 `@topos/plugin-node-api` 的子进程引导脚本（不在插件入口的模块图里）。
  这只是文本扫描，不是证明。
