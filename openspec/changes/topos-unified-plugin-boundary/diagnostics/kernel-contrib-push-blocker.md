# Core `kernel-plugin-contrib` push blocker 诊断

> 日期：2026-10-04  
> 范围：只诊断，不修改生产代码或测试  
> 结论：两条失败是**测试预期陈旧**。`createKernelPluginRegistry()` 刻意把插件传入的
> `ToolExtension` 包装成可信注册面签发的 extension，以便在求值时覆盖每件工具自报的
> `owner`。函数引用不再相等是实现可信所有者语义的必然后果，不是生产身份语义回归。

## 1. 稳定复现

在仓库根运行：

```bash
env PATH="/Users/custw/.nvm/versions/node/v24.21.0/bin:/Users/custw/.local/bin:/usr/bin:/bin" \
  pnpm --filter @topos/core exec vitest run \
  test/composition/kernel-plugin-contrib.test.ts --reporter=verbose
```

结果为 49 条中 47 条通过、2 条失败：

1. `未绑定的贡献记在一个刺眼的名下 > 直接用未绑定那一面也收得下……`
   （`packages/topos-core/test/composition/kernel-plugin-contrib.test.ts:540`）；
2. `工具贡献的归属 > 经 forPlugin 收下的工具记着是谁给的`
   （同文件 `:562`）。

两条差异完全相同：期望 `extension: [Function spy]`，实际
`extension: [Function extension]`。失败发生在注册后读取贡献数组时，尚未进入工具装配、
agent loop 或 presentation materialization；因此问题边界就在注册器是否应保留原函数引用。

## 2. 首个差异点

生产路径唯一的引用替换点是：

- `packages/topos-core/src/composition/kernel-plugins.ts`
- 符号：`createKernelPluginRegistry()` → `faceOf()` → `addToolExtension()`
- 当前约 `379–384` 行

当前逻辑不是保存原始 `extension`，而是保存包装函数：

```ts
toolExtensions.push({
  pluginId,
  extension: (context) =>
    extension(context).map((tool) => Object.freeze({ ...tool, owner: pluginId })),
});
```

所以 Vitest 显示的 `[Function extension]` 只是对象属性上的匿名函数被 JavaScript 推断出的
函数名。它不表示插件贡献丢失，也不表示调用了错误 extension。

`git blame` 和前后版本对照把首次改变钉在提交：

```text
199b4c8fed4a316cf34abc0777640982e6248e9a
refactor(plugin): 收口插件所有权与作用域
2026-10-04T05:45:47-07:00
```

该提交之前是：

```ts
toolExtensions.push({ pluginId, extension });
```

该提交同时在 `packages/topos-core/src/tools/types.ts` 给 `Tool` 加入 `owner`，并明确写下：

```ts
/** 注册面按受信插件清单盖上的所有者；插件自报值会被注册面覆盖。 */
readonly owner?: string | undefined;
```

但是提交没有修改 2026-08-24 已存在的两条引用相等断言。也就是说：生产契约变了，旧断言
仍在检查包装前的实现细节，这就是首个错误引入点。

## 3. 为什么包装是契约，而不是可删的多余层

### 3.1 所有者不能由插件自报

`forPlugin(pluginId)` 的 `pluginId` 来自加载器按受信包绑定的注册面，而不是插件传入的
工具对象。插件代码与 core 同进程、同信任级，但“这件贡献属于哪个已批准包”仍必须由
加载路径盖章；否则插件可以返回：

```ts
{ ...tool, owner: '@other/plugin' }
```

把展示、历史兼容或冲突诊断归到另一个包名下。`owner: pluginId` 必须覆盖插件自报值，
不能写成 `tool.owner ?? pluginId`。

同一原则已经出现在相邻契约中：

- `KernelPluginExpertContribution.pluginId` 的注释明确说由加载器按包绑定，不靠插件自报；
- `addPromptDirectory()` 会覆盖插件自报的 `origin`；
- `registerPluginRunInterceptor()` 显式接收绑定后的来源，不接受插件自报；
- `Tool.owner` 的类型注释明确规定“注册面盖章、插件自报覆盖”。

工具若反而保留原函数且信任返回对象的 `owner`，会成为同一注册面里唯一可伪造来源的一档。

### 3.2 `owner` 已进入持久展示身份链

`packages/topos-core/src/loop/presentation-materialization.ts` 的 `presentationsOf()` 从最终工具表
读取：

```ts
{ owner: tool.owner ?? 'topos.runtime', uiPresentation: tool.uiPresentation }
```

它随后把 owner 写入 tool presentation pending/receipt。`design.md` §4.1、§12.4、§15 以及
`specs/unified-plugin-contract/spec.md` 的“工具展示语义归属插件并随事件封存”共同要求：

- app 不按 tool id 维护第二张名字/展示映射；
- 历史展示由事件快照/receipt 重放；
- 所有权必须能绑定到实际插件，而不是由插件冒充另一个 owner；
- 冻结 v1 的裸 tool id 以后还要与 append-only ownership claim 对账。

因此删掉包装虽能让这两条旧断言变绿，却会让工具回落到插件自报 owner 或
`topos.runtime`，破坏后续 receipt 的身份依据。

### 3.3 没有消费者依赖 extension 的引用同一性

`ToolExtension` 在 `packages/topos-core/src/composition/tools.ts` 只是一个调用契约：

```ts
export type ToolExtension = (context: ToolExtensionContext) => readonly Tool[];
```

仓库消费者均把 `KernelPluginToolContribution.extension` 映射到运行配置后调用：

- `packages/topos-core/src/composition/tools.ts` 的 `appendExtensionTools()`；
- `packages/topos-cli/src/commands/runtime-plugins.ts`；
- `packages/topos-host/src/kernel-plugins.ts` / `run-wiring.ts`；
- core 的 kernel plugin smoke 测试。

全仓没有 `extension === original`、按函数引用做 key、读取函数自定义属性或依赖函数名的生产代码。
故引用同一性从未是公开契约；调用语义和返回工具身份才是。

## 4. 判定矩阵

| 问题                        | 证据                                                       | 判定 |
| --------------------------- | ---------------------------------------------------------- | ---- |
| 注册器是否仍保存贡献者 id？ | contribution 外层 `pluginId` 未变                          | 是   |
| 原 extension 是否仍被执行？ | 包装函数直接调用 `extension(context)`                      | 是   |
| 返回工具行为是否保留？      | 仅浅复制工具并覆盖 `owner`，`execute` 等成员保留           | 是   |
| 函数引用是否承诺保留？      | 类型、注释、消费者均无此承诺                               | 否   |
| 包装是否有新的必要语义？    | 可信注册面覆盖工具自报 owner，供 presentation receipt 使用 | 是   |
| 删除包装是否会修复根因？    | 只会迎合旧断言，同时恢复 owner 冒充漏洞                    | 否   |

最终判定：**生产代码的包装方向正确；失败的两条测试把历史实现细节误当成契约。**

## 5. 最小修复

只改 `packages/topos-core/test/composition/kernel-plugin-contrib.test.ts`，不要回退生产包装。

两条测试都应从“保存的是同一个函数对象”改为验证以下可观察行为：

1. 外层 contribution 的 `pluginId` 分别是 `UNBOUND_PLUGIN_ID` 与 `PLUGIN`；
2. 取出的 `extension` 可调用，并且只调用一次原始 spy、原样传递 context；
3. 返回的每件工具都被覆盖为绑定的 `pluginId`；
4. 输入工具故意自报另一个 owner，证明注册面覆盖而不是缺省填充；
5. 未绑定面同样盖成 `UNBOUND_PLUGIN_ID`，从而保持现有刺眼降级语义。

建议在测试文件内放一个最小 `Tool` fixture（形状可照
`test/composition/agent-assembly.test.ts` 的 `NOOP_TOOL`），而不是用 `as never` 掩盖返回值：

```ts
const tool: Tool = {
  name: 'Probe',
  owner: '@spoofed/plugin',
  description: '测试工具',
  inputSchema: { type: 'object', properties: {} },
  execute: async () => ({ ok: true, output: '完成' }),
};
const spy = vi.fn(() => [tool]);

registrar.forPlugin(PLUGIN).addToolExtension(spy);

const contribution = registrar.toolExtensions[0];
expect(contribution?.pluginId).toBe(PLUGIN);
expect(contribution?.extension(context)).toEqual([{ ...tool, owner: PLUGIN }]);
expect(spy).toHaveBeenCalledWith(context);
```

这里不必断言 `extension !== spy`；那仍是实现细节。owner 覆盖断言已经会在错误地保存原函数时
失败，区分力更强。

可顺手增强 `test/composition/kernel-plugins.test.ts` 的真实加载纵切：它目前只断言包装 extension
返回的工具名，未断言 `owner`。这不是解除本次 blocker 的必需改动，但补上
`owner === manifest package name` 能证明加载器的 `registryFor` 绑定与注册器盖章真正 Wire 到一起。

## 6. 验证命令

修复测试后按由窄到宽运行：

```bash
env PATH="/Users/custw/.nvm/versions/node/v24.21.0/bin:/Users/custw/.local/bin:/usr/bin:/bin" \
  pnpm --filter @topos/core exec vitest run \
  test/composition/kernel-plugin-contrib.test.ts --reporter=verbose
```

```bash
env PATH="/Users/custw/.nvm/versions/node/v24.21.0/bin:/Users/custw/.local/bin:/usr/bin:/bin" \
  pnpm --filter @topos/core exec vitest run \
  test/composition/kernel-plugins.test.ts \
  test/node/kernel-plugins-smoke.test.ts \
  test/loop/presentation-materialization.test.ts --reporter=verbose
```

```bash
env PATH="/Users/custw/.nvm/versions/node/v24.21.0/bin:/Users/custw/.local/bin:/usr/bin:/bin" \
  pnpm --filter @topos/core test
```

最后运行：

```bash
git diff --check
```

## 7. 变异计划

每次只改坏一处，运行第一条定向命令，记录红灯数，然后逐字节还原并用
`git diff --check` 与修改前保存的文件摘要确认恢复。

| 变异                      | 临时错误实现                                        | 必须被哪条断言杀死                    |
| ------------------------- | --------------------------------------------------- | ------------------------------------- |
| M1：去掉包装              | 改回 `toolExtensions.push({ pluginId, extension })` | 插件自报 `@spoofed/plugin` 未被覆盖   |
| M2：只补缺省 owner        | `owner: tool.owner ?? pluginId`                     | 自报 owner 仍胜出，覆盖断言失败       |
| M3：盖错为未绑定          | `owner: UNBOUND_PLUGIN_ID`                          | `forPlugin(PLUGIN)` 的返回 owner 失败 |
| M4：未绑定面冒充 platform | 未绑定分支写 `topos.runtime`                        | 未绑定测试的 owner 失败               |
| M5：未调用原贡献          | 包装直接 `return []`                                | 返回工具与 spy 调用断言同时失败       |
| M6：丢失 context          | 调用原 extension 时传另一对象                       | `toHaveBeenCalledWith(context)` 失败  |

定向变异执行命令统一为：

```bash
env PATH="/Users/custw/.nvm/versions/node/v24.21.0/bin:/Users/custw/.local/bin:/usr/bin:/bin" \
  pnpm --filter @topos/core exec vitest run \
  test/composition/kernel-plugin-contrib.test.ts --reporter=verbose
```

其中 M1、M2 是最低限度必须杀死的两个变异。若新测试只能发现函数引用不同、却杀不死 M2，
说明测试仍在测表现层，没有守住“受信注册面覆盖插件自报 owner”这一真正契约。

## 8. 风险与非目标

- 不要为了保留引用相等而给原函数挂属性或用 WeakMap 旁路 owner；这会把身份分散成第二真相源。
- 不要让插件自行填写 contribution 外层 `pluginId`；绑定必须来自加载器发出的注册面。
- 不要把 wrapper 命名为某个插件 id 后再断言函数名；函数名不参与协议、持久化或诊断。
- 当前包装对工具对象做浅复制并冻结新对象。是否必须冻结不是这两条失败能够证明的契约，
  本次最小修复不应额外锁定 `Object.isFrozen()`，除非另有安全裁决明确要求。
- 这次只修测试契约；legacy tool ownership catalog、compat digest/tombstone 仍是 tasks 3.11d 的
  独立未完成工作，不能用当前运行期 `Tool.owner` 冒充已经完成。
