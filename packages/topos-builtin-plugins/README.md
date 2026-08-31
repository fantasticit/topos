# @topos/builtin-plugins

十四个随仓官方插件的唯一聚合目录。这里只决定发行版带哪些插件，不实现业务、不创建基础接缝，也不是第三个组合根。

## 两个入口

| 公开入口                    | 导出                     | 消费者                       |
| --------------------------- | ------------------------ | ---------------------------- |
| `@topos/builtin-plugins`    | `BUILTIN_PLUGIN_MODULES` | CLI 与桌面 host 的通用安装器 |
| `@topos/builtin-plugins/ui` | `BUILTIN_UI_MODULES`     | App 的通用 UI 模块宿主       |

Node 目录在 [src/catalog.ts](src/catalog.ts)，浏览器目录在 [src/ui.ts](src/ui.ts)。浏览器不应导入 Node 目录。
每个插件负责自己的定义、运行贡献、控制、CLI、生命周期、诊断与适用 UI；这里只 import 和列举。

## 修改规则

- 修改已有插件：改插件本包，通常无需改目录；更不需要向 host/CLI/App 添加插件名分支。
- 新增官方插件：把生产依赖加入 [package.json](package.json)，登记 Node 定义，有 UI 则聚合浏览器模块，并更新目录一致性验证。
- 动态用户插件：不进入这个目录，走磁盘发现、摘要授信与同一注册协议。动态安装目前不扩展顶层 CLI。
- 桌面 sidecar 从 host 的生产依赖图遍历本目录及插件，不维护第二份包名单。

插件的 canonical owner 是 `package.json.name`。静态定义和独立发行的 `activate` 应复用同一实现；能力 id 不能替代 owner。

## 验证

在仓库根执行：

```bash
pnpm build
pnpm --filter @topos/builtin-plugins typecheck
pnpm --filter @topos/builtin-plugins lint
pnpm --filter @topos/builtin-plugins test:coverage
```

[test/distribution.test.ts](test/distribution.test.ts) 验证真实 Node 发行入口的发现、批准、激活和撤销；[test/ui-bundle.test.ts](test/ui-bundle.test.ts) 使用 fixture 验证 UI 打包器。
十四个官方 UI bundle 的真实 App 动态装载测试位于 [plugin-bundle-installation.test.ts](../topos-app/test/plugin-bundle-installation.test.ts)，构建后另运行：

```bash
pnpm --filter @topos/app exec vitest run test/plugin-bundle-installation.test.ts
```

[test/package/catalog-boundary.test.ts](test/package/catalog-boundary.test.ts) 守住宿主不得直接引用官方插件的边界。

开发步骤见 [create-topos-plugin](../topos-plugin-skill/assets/skills/create-topos-plugin/SKILL.md)，设计裁决见[完整纵向架构](../../openspec/changes/topos-plugin-vertical-slice/design.md)。
