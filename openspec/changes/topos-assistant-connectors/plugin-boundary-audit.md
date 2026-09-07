# 知识库与定时任务插件归属审计

## 结论

当前两者均未完整插件化。导航声明属于插件，不代表页面、状态与控制面也属于插件。本次只纠正导航额外留白，并记录审计结果；下述跨包迁移尚未实施。

## 知识库

- `packages/topos-plugin-wiki/src/` 提供工具、提示词、布局、调查与文档解析。`browser.ts` 提供导航元数据、快照类型、链接解析和快照构建，不提供页面。
- `packages/topos-app/src/features/wiki/` 仍拥有 WikiPane、WikiArticle、WikiImage、WikiGraph、样式、useWiki、服务契约和 RPC 适配。`data/wiki-service.ts` 直接调用 wiki.snapshot、wiki.image、wiki.delete。
- `packages/topos-app/src/app/composition/wiki-actions.ts` 提供专用任务创建适配；AppWorkspace 创建 wiki 服务，路由层显式装配知识库页面。
- `packages/topos-host/src/wiki-rpc.ts` 不只是注册入口，还实现知识库目录扫描、文件数与字节预算、删除及快照处理；`wiki-image.ts` 实现知识库图片格式、路径和读取限制。`control.ts` 直接注册 WIKI_METHODS/handleWiki。

因此不能声称知识库全部由 plugin-wiki 提供。此前知识库设计主动将 UI 分层放入 app、文件读取放入 host；用户本次要求改变的是该归属裁决，不是仅调整导航顺序。

## 定时任务

- `packages/topos-plugin-automation/src/` 已提供任务类型、调度计算、时区规则及生命周期提示；node 入口提供存储、循环执行、工具等。browser.ts 目前只提供导航声明。
- `packages/topos-app/src/features/automation/` 仍拥有全部编辑与列表 UI、样式、useAutomation、草稿与校验、时间处理、视图投影、服务与 RPC 命令适配。
- app/composition/live-state.ts 直接保存 AutomationSnapshot；AppWorkspace 创建服务并维护专用快照，页面路由显式提供编辑上下文。
- `packages/topos-host/src/automation-rpc.ts` 定义 list/read/save/delete/runs 控制面及任务行转换。`automation/dispatch.ts` 实现定时任务会话标识、预授权与会话派发；`automation/outcome.ts` 追踪运行结果；`automation/wiring.ts` 保存调度器与存储接线；`connectors/automation.ts` 参与通道投递。control.ts 直接注册 AUTOMATION_METHODS/handleAutomation。

因此定时任务也不符合“插件提供全部功能，app 不写专用适配”的要求。

## 后续迁移边界

1. 建立通用插件页面贡献、状态与 RPC 注册协议；插件分别通过浏览器 UI 入口与 node 入口提供实现。不能让插件反向引用 app 或 host。
2. 将两套 features 的专用页面、状态、业务服务及控制面迁入对应插件；app 只保留通用页面容器和平台能力接口。
3. 将知识库扫描策略、图片规则、定时任务结果投影等专用业务移入插件。宿主仍负责注入工作区访问、文件能力、会话执行、权限、事件与时钟；不能为搬文件破坏组合根或安全边界。
4. 将专用路由判断、专用全局状态字段与 control.ts 专用处理器改为贡献注册。导航图标解析可由通用图标渲染器负责。
5. 迁移现有行为测试并补齐边界门禁：app 不再包含两套业务实现与专用 RPC 字符串，插件无反向依赖，浏览器构建不引入 node 实现，插件启停仍控制入口和执行能力。

尚未实施以上迁移，不能将此次导航整理作为其完成证据。
