# 腾讯自选股股票投研专家团

六位投研专家团，兼擅产业策略、信号捕捉、估值定价、逆向布局、基本面与短线，基于实时行情多视角研判。

此包随 `@topos/experts` 分发，由桌面端与命令行宿主自动读取 `expert.json`。在专家目录选择或召唤；团队成员与工具权限由宿主装配。无需另行安装源平台插件。

## 技能与资源

- `stock-partner-team/md-to-html`
- `stock-partner-team/westock-data`
- `stock-partner-team/westock-tool`

通过 `Skill` 加载技能，并以返回的 `SKILL_ROOT` 定位参考文档与脚本。资源目录只读；中间文件写入工作区 `drafts/`，最终交付放 `out/`。工具是否可用以本轮工具表为准，未配置外部服务时不得声称已经联网、生成媒体或查询到实时数据。

适配范围与来源见 `openspec/changes/topos-import-expert-assets/proposal.md`。

## 可选外部能力

网页查询需要用户配置服务器 ID 为 `search` 的 MCP，成员仅获取已注册的 `mcp__search__*` 工具。未配置时使用用户提供的资料，明确哪些实时事实无法核验。

金融数据需要用户配置服务器 ID 为 `westock-mcp` 的 MCP；本包声明只读取数 `data_*` 和筛选 `tool_*` 工具，不声明自选股修改或交易工具。参考文档中的裸工具名为远端名称，调用时使用完整的 `mcp__westock-mcp__...` 名称，参数以实际 schema 为准。
