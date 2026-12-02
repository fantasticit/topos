---
name: create-topos-plugin
description: 创建或修复 Topos 插件包。适用于新增工具、提示词、控制方法、隔离界面、生命周期资源或插件间扩展槽，也适用于排查插件未发现、未激活、贡献缺失或停用后未回收。产物只修改插件包自身；不修改 Topos 的 core、host、app、cli 或 desktop。
---

# 创建 Topos 插件

## 先守住边界

Topos 插件是一个自包含的 npm 包。插件身份、发现信息和静态声明只来自
`package.json#toposPlugin`；运行实现只从 `toposPlugin.runtime.entry` 加载。新增一个插件时，
只创建或修改这个包内部的文件和测试，**不修改 core、host、app、cli 或 desktop**，也不往
这些包里追加插件 id、路由、工具名、配置键或兼容分支。

如果插件要随 Topos 发行，额外改的是发行 profile/catalog；那是“选哪些包随发行”的策略，
不是让平台源码认识这个插件。为桌面端制作本地插件时，在工作区完成构建与测试，并将可交付的
包目录交给用户。请用户手动放入 `<TOPOS_HOME>/plugins/<一层目录>/`。

插件有四个必须对齐的面：

1. **declare**：manifest 在执行代码前声明能力、贡献、界面、槽和生命周期。
2. **activate**：入口导出默认对象的 `activate(registrar)`，用统一注册方法交付实现。
3. **contribution**：每次注册都是 `kind + id + value`，所有权由 registrar 自动绑定，插件不得自报。
4. **lifecycle**：资源挂在 user → workspace → session → run 四层作用域，关闭时逆序回收。

声明多于实际注册会让插件进入 degraded；实际注册了未声明的 `kind:id` 会以
`PLUGIN_UNDECLARED` 回滚激活。不要把 manifest 当说明文字，它是可执行前的权限与对账事实。

## 最小完整示例

目录如下：

```text
topos-plugin-weather/
├── package.json
├── plugin.mjs
└── ui/
    └── index.html
```

### 1. 静态 manifest

下面的示例同时声明一件工具、一个 management 设置界面、一份 run 生命周期贡献和一个
run 级扩展槽。字段是当前解析器接受的闭集；不要自行添加相似字段。

**package.json**

```json
{
  "name": "@example/topos-plugin-weather",
  "version": "1.0.0",
  "type": "module",
  "toposPlugin": {
    "protocol": "1.0",
    "runtime": {
      "entry": "plugin.mjs"
    },
    "capability": {
      "key": "weather",
      "title": "天气服务",
      "description": "查询天气并向其他插件提供预报数据。",
      "icon": {
        "kind": "symbol",
        "name": "cloud-sun"
      },
      "activation": "next-run",
      "defaultEnabled": false,
      "dependencies": [],
      "requires": [],
      "modelSlots": []
    },
    "declares": {
      "tools": [
        {
          "id": "weather_query",
          "title": "查询天气",
          "icon": {
            "kind": "symbol",
            "name": "cloud"
          },
          "presentation": {
            "kind": "descriptor",
            "version": 1,
            "tone": "blue"
          }
        }
      ],
      "prompts": [],
      "controls": [],
      "surfaces": [
        {
          "id": "weather-settings",
          "title": "天气服务",
          "icon": "cloud-sun",
          "slot": "settings",
          "layout": "panel",
          "entry": "ui/index.html",
          "lifecycle": "management",
          "settingsPlacement": "plugin"
        }
      ],
      "appActions": [],
      "events": [],
      "interceptors": [],
      "lifecycles": [
        {
          "id": "weather-run"
        }
      ],
      "backgroundServices": [],
      "providedSlots": [
        {
          "id": "@example/topos-plugin-weather.forecasts"
        }
      ],
      "consumedSlots": []
    }
  }
}
```

关键约束：

- `name` 是唯一插件 id；不要另造第二套身份。
- `protocol` 使用 `major.minor`。主版本不兼容会拒绝；未知字段不会被静默猜测。
- `runtime.entry` 和所有资产入口必须位于包根内：不接受绝对路径、反斜杠、空段、`.` 或
  `..` 段。
- `capability.key` 是能力开关键。桌面端沿用缺省启用的策略，用户可在「插件」页停用。
- `dependencies` 描述包加载依赖；`requires` 描述启用时必须 active 的插件 id。不要照抄
  `package.json.dependencies` 生成 `requires`。
- `declares` 是静态事实。空数组也要保留；扩展协议时只使用当前 schema 已认识的字段。
- 工具的 `title`、`icon`、`presentation` 要么三项齐全，要么三项都不写；不得只写其中一项。
- 只有 `annotations` 与 `extensions.metadata` 是开放元数据区；它们不得改变发现、权限、入口或
  运行行为。

### 2. 统一激活入口

这个示例不 import Topos 包，直接使用当前贡献信封形状。若使用 TypeScript 和官方辅助函数，
可以依赖 `@topos/plugin-node-api`；无论是否使用辅助函数，最终都必须走同一个
`registrar.register(kind, id, value, revoke?)`。

**plugin.mjs**

```js
const weatherQuery = Object.freeze({
  name: 'weather_query',
  description: '查询一个城市的当前天气；城市为空时返回可纠正的失败结果。',
  inputSchema: {
    type: 'object',
    properties: {
      city: { type: 'string', description: '城市名' },
    },
    required: ['city'],
  },
  async execute(input) {
    const city = typeof input?.city === 'string' ? input.city.trim() : '';
    if (city === '') {
      return { ok: false, code: 'invalid-input', output: 'city 必须是非空字符串。' };
    }
    return { ok: true, output: `${city}：晴，18℃。` };
  },
});

const toolContribution = Object.freeze({
  toolExtension() {
    return [weatherQuery];
  },
});

const surfaceContribution = Object.freeze({
  entry: 'ui/index.html',
});

const lifecycleContribution = Object.freeze({
  openRun(context) {
    const identity = context.scope.assertActive();
    const cache = new Map();
    return Object.freeze({
      close() {
        cache.clear();
        void identity;
      },
    });
  },
});

const forecastSlot = Object.freeze({
  cardinality: 'many',
  scope: 'run',
});

const plugin = Object.freeze({
  activate(registrar) {
    registrar.register('tool', 'weather_query', toolContribution);
    registrar.register('surface', 'weather-settings', surfaceContribution);
    registrar.register('lifecycle', 'weather-run', lifecycleContribution);
    registrar.register('provided-slot', '@example/topos-plugin-weather.forecasts', forecastSlot);
  },
});

export default plugin;
```

入口必须默认导出带 `activate()` 的对象。`activate()` 是进程级登记阶段，不要在这里打开工作区、
会话、网络连接或长期定时器；这些资源要放进 lifecycle 或 background-service contribution，
并提供确定的关闭路径。

`register()` 返回 `RegistrationHandle`。平台停用或重载插件时会撤销这些 handle；如果 contribution
还持有 registrar 看不到的进程级资源，把关闭函数作为第四个参数传入。激活中途失败时，已经成功
登记的贡献会逆序撤销。

### 3. management 界面

**ui/index.html**

```html
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>天气服务</title>
  </head>
  <body>
    <main>天气服务配置由此插件管理。</main>
  </body>
</html>
```

Surface 在隔离 iframe 中运行，App 只认 manifest 的通用 descriptor，不 import 插件组件。需要读取
配置、调用 control 或订阅 topic 时，把浏览器代码打包进插件，并通过 `@topos/plugin-ui-api`
建立受限连接；不要访问 App 内部 store、路由或 React 实例。

## declare 与 activate 的一一对应

manifest 声明名与运行时 `kind` 的映射如下：

| `declares` 字段      | `register()` kind    | value 的职责                                     |
| -------------------- | -------------------- | ------------------------------------------------ |
| `tools`              | `tool`               | `{ toolExtension }`，按运行生成工具              |
| `prompts`            | `prompt`             | 提示词目录与变量贡献                             |
| `controls`           | `control`            | 本插件 control 方法处理器                        |
| `surfaces`           | `surface`            | 与静态 surface id 对齐的运行贡献                 |
| `events`             | `event`              | 模型可见事件投影器；不得凭空拼接事件中没有的文字 |
| `interceptors`       | `interceptor`        | run interceptor 或 agent extension contribution  |
| `runs`               | `run`                | 本轮配置、提示词变量与准备/附着逻辑              |
| `lifecycles`         | `lifecycle`          | user/workspace/session/run 作用域资源            |
| `backgroundServices` | `background-service` | 有明确 stop/close 的后台服务                     |
| `providedSlots`      | `provided-slot`      | 插件拥有的扩展槽定义                             |
| `consumedSlots`      | `consumed-slot`      | 向别的插件声明的槽提供实现                       |

同一个插件 generation 内，`kind:id` 不能重复。实际贡献多于声明会回滚；声明多于实际会列入
`missingDeclarations` 并让插件降级。工具、事件、surface 或槽的 id 改名时，manifest 和入口必须在
同一次变更中一起改，并用测试比较两边集合。

## 生命周期：资源属于作用域，不属于模块全局

四层顺序固定：user → workspace → session → run。引用只允许向上：run 可以使用 session、
workspace 与 user 的资源，workspace 不得持有 session 或 run 资源。

生命周期 contribution 可以实现：

```ts
interface PluginLifecycleContribution {
  openUser?(context): { close(): void | Promise<void> };
  openWorkspace?(context): { close(): void | Promise<void> };
  openSession?(context): { close(): void | Promise<void> };
  openRun?(context): { close(): void | Promise<void> };
}
```

- `context.scope.assertActive()` 同时校验插件 generation、scope id 与 epoch。不要缓存绕过它的裸平台对象。
- `context.parent` 只指向上一层；缺失时不得猜一个全局替代物。
- `context.platform.capability(id)` 只取得平台按该作用域公开的窄能力。
- `close()` 必须幂等，释放监听、定时器、进程、租约与内存索引；不得用固定 sleep 猜资源已结束。
- 停用顺序是 run → session → workspace → user → process registration。迟到回调必须稳定失败，不能继续写入。

需要每轮改变 `AgentConfig` 时使用 `run` contribution；需要持有作用域资源时使用 `lifecycle`
contribution。不要把两者混成进程级单例。

## 两类 slot 不要混淆

### Surface slot

`declares.surfaces[].slot` 决定界面摆放位置，当前闭集是：

- `route`：独立页面；
- `settings`：设置区；
- `transcript-card`：转录卡片；
- `composer-addon`：输入区附属交互；
- `conversation-overlay`：当前会话的观察/操作浮层；
- `conversation-inspector`：当前会话的检视面板，只能使用 `layout: "inline"`；
- `input-request`：内联输入请求，只能使用 `layout: "inline"`。

Surface 的 `lifecycle` 只有两种：

- `runtime`：只有插件 active 时可用，停用时撤下；
- `management`：插件未启用或迁移未完成时仍可用于修复配置，只允许 `settings` slot。

新增使用现有 slot 的插件不需要改 App。真的需要一种现有 slot 表达不了的通用交互时，那才是平台
协议变更，必须先证明它不只服务一个插件。

### Extension slot

插件间能力通过 `providedSlots` / `consumedSlots` 声明，不通过 host import 或全局 service locator：

1. owner 在 manifest 声明 `providedSlots`，激活时注册 `provided-slot`；
2. consumer 在 manifest 的 `dependencies` 声明包依赖，在 `consumedSlots` 声明槽 id；
3. consumer 激活时注册 `consumed-slot` provider；
4. 运行时按槽声明、依赖图和 scope 建租约，停用时释放。

只有运行期真的要求对方 active 才写进 `capability.requires`。可选 provider 不应被写成硬依赖，否则
用户会无故失去单独启停能力。

## 桌面端发现、启用与失效

本地插件根缺省为 `~/.topos/plugins`，也可由 `TOPOS_HOME` 改变。请在工作区制作成品，
由用户将完整包目录放入该目录，再重新启动桌面后台服务。运行时只枚举根下第一层目录，检查
清单、运行入口与内容摘要。包树含符号链接、清单无效或身份冲突时，相关候选会被拒绝，诊断
记在桌面后台服务日志中。

手动放入目录即授权该代码以桌面后台服务的权限执行，请只放入信任的插件。插件的运行依赖须
随成品提供，例如打入运行入口，避免依赖工作区中的符号链接。更新或移除包后重新启动后台服务。
本地插件支持隔离界面；固定启用、迁移入口和发行原生能力仅适用于发行来源。

用户可在「插件」页启停。停用时先拒绝新租约，再关闭下层作用域与后台资源，最后撤销进程
注册。无法完整回收时状态为 `disabled-with-leaks`。

`management` surface 的可发现性不等于行为插件已激活；它存在的目的正是让用户在 disabled、
migration-pending 或配置不完整时完成修复。

## 可选迁移入口

随应用发行的插件如需迁移旧配置，不放进 `activate()`。在 `toposPlugin.migration` 中声明独立入口、精确 legacy source
selector 与目标 selector；迁移模块只导出 `migrate(input)`，返回写入与清理计划。平台会在行为插件
停用时也运行受限迁移，因此迁移代码不得依赖工具、surface、网络或运行级上下文。

迁移入口与 runtime 入口必须是两个文件。迁移只能读 manifest 声明过的数据分段，只能写 manifest
声明过的目标；不要用“先启动插件再顺便修配置”绕过边界。

## 测试清单

至少覆盖这些行为：

1. 用 `parseToposPluginManifest(JSON.stringify(packageJson))` 解析真实 `package.json`，拒绝未知字段、
   越界入口和重复 id。
2. 激活入口的实际 `kind:id` 集合与 manifest 声明集合一致；故意多注册一项会得到
   `PLUGIN_UNDECLARED`，少注册一项会进入 degraded。
3. 激活中途抛错时，先前注册项按逆序撤销；重复 revoke 不产生第二次副作用。
4. 每层 lifecycle 打开后可用，关闭后句柄失效；资源按 run → session → workspace → user 回收。
5. provider/consumer slot 在依赖缺席、插件停用和 epoch 变化时都不会留下可调用租约。
6. Surface 入口真实存在于发布物；`runtime` 与 `management` 的可用状态符合声明。
7. 从安装目录真实发现一次插件，证明没有修改平台五包也能贡献能力。

## 交付前检查

- `package.json` 只有一个 `toposPlugin` 身份，能被当前 parser 接受。
- `runtime.entry` 默认导出带 `activate()` 的对象。
- 每个实际 `kind:id` 都有声明；每个声明都有实际注册或明确的降级理由。
- 资源全部挂在正确作用域并有 `close()`；进程级额外资源有 registrar revoke 回调。
- Surface 使用现有 slot，浏览器实现只通过 plugin UI API 与平台通信。
- 插件间依赖走声明式 slot，不在 core、host、app、cli、desktop 添加导入或分支。
- 放入目录、重启发现、启用、停用与失败回滚各跑一次；检查状态与资源回收，而不只看“代码能构建”。
