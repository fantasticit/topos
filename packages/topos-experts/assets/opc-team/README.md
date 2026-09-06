# 一人公司专家团

基于由Easy创作的《一人企业方法论》，9位专家陪你走完从资源盘点、利基定位到MVP、转化、复盘的一人公司全流程共创

此包随 `@topos/experts` 分发，由桌面端与命令行宿主自动读取 `expert.json`。在专家目录选择或召唤；团队成员与工具权限由宿主装配。无需另行安装源平台插件。

## 技能与资源

- `opc-team/opc-asset-ops`
- `opc-team/opc-business-model-design`
- `opc-team/opc-conversion-loop`
- `opc-team/opc-dashboard-review`
- `opc-team/opc-mvp-designer`
- `opc-team/opc-niche-positioning`
- `opc-team/opc-orchestrator`
- `opc-team/opc-resource-audit`
- `opc-team/opc-value-proposition`

通过 `Skill` 加载技能，并以返回的 `SKILL_ROOT` 定位参考文档与脚本。资源目录只读；中间文件写入工作区 `drafts/`，最终交付放 `out/`。工具是否可用以本轮工具表为准，未配置外部服务时不得声称已经联网、生成媒体或查询到实时数据。

适配范围与来源见 `openspec/changes/topos-import-expert-assets/proposal.md`。

## 可选外部能力

网页查询需要用户配置服务器 ID 为 `search` 的 MCP，成员仅获取已注册的 `mcp__search__*` 工具。未配置时使用用户提供的资料，明确哪些实时事实无法核验。
