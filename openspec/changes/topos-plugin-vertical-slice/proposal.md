# 提案：官方插件纵向独立化

## 问题

Topos 当前把两种不同的东西都称为插件：运行时从 `<home>/plugins` 发现并授信的内核插件，
以及由两个组合根编译期直接链接的十四个官方能力块。后者虽然已经拆成独立包，但其
capability 元数据、运行装配、RPC、CLI、生命周期、诊断与 App 呈现仍散落在 core、host、
CLI 与 App。删除一个插件包不会让对应复杂度一并消失，只会留下坏掉的 import 与宿主分支；
按删除测试，它们仍是 shallow Module，缺少 Depth 与 Locality。

## 目标

1. 加深现有内核插件 Module，不新建第三套插件体系。
2. 十四个官方插件全部通过同一 Plugin Interface 贡献运行时、能力、控制面、CLI、生命周期、
   诊断、插件间服务与 UI。
3. host 与 CLI 只提供通用 Adapter，不再直接 import 官方插件或按插件 id 分支。
4. App 实现完整、有限、版本化的 slot Interface；插件拥有自己的呈现清单和 UI Implementation。
5. 内置插件与用户插件只在发现与授信 Adapter 上不同。

## 非目标

- 不改变第三方插件与 core 同进程、同权限的既有裁决。
- 不把 React、App 状态或 DOM 放进 core。
- 不把插件自有能力塞进 core 的十个能力接缝。
- 本轮不开放第三方插件顶层 CLI 命令；它会迫使 `--help` 在解析参数前读盘并可能触发授信。
- 不要求每个插件占满所有 slot；没有真实 UI 的插件不注册空座位。

## 完成判据

- host/CLI `src/**` 不再直接 import `@topos/plugin-*`；唯一聚合点是 `@topos/builtin-plugins`。
- App 通用层不认识官方插件 id、专属工具名、assignee、事件类型或路由。
- 删除任一插件及 catalog 项后，core/host/app/cli 仍可构建；其贡献明确消失而宿主不崩。
- fixture 插件只改自身与 catalog，即可贡献工具、提示词、RPC、CLI、生命周期、诊断和全部 UI slot。

