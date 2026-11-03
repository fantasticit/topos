# 设计：后台激活后的插件状态同步

## 根因

`diagnosis.md` 第 2 节第 4 条与第 3 节已复现：Host 在后台激活结束后广播 `catalog`；App 的 `use-catalog-invalidation` 随即调用 `refreshPluginCatalog`，但后者只派发 `pluginCatalog`。首轮 `loadInitial` 则从同一份 `plugin.list` 响应派发 `pluginCatalog` 和 `capabilities`。`live-state` 的 `hydrate` 仅覆盖本次携带的字段，故目录变新时，启用、就绪、配置缺口与模型槽仍旧。

## 修法与边界

在 `host-commands.ts` 抽取一份响应投影，首轮读取与失效重读均调用它。成功响应以一次 `hydrate` 同时更新两张表，避免两次 RPC 之间状态交叉；失败时不派发这两张表，沿用旧值。`use-catalog-invalidation` 保留按修订号重读，`live-state` 保留现有字段合并规则。配置入口继续由目录状态和能力行推导，无需改变判据。

宿主侧验证控制面在激活过程中可读到 `activating`，完成激活后广播目录失效，再读到 `active`。平台代码与测试只使用合成插件夹具，不写具体插件知识。

## 界面设计裁决

本次使已有状态与既有配置入口正确反映宿主事实，不新增页面、控件、交互或文案。依指挥方裁决无需新 UX 初稿；行为验收以本 change 的规格和自动化测试为准。

## 待确认

诊断中的“插件开关 ≠ 账号连接”属于独立问题。需用户明确页面、具体卡片及实际安装包后再判断消息通道连接；本次不改该链路。
