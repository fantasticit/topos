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

### 任务内服务配置

桌面端在启动此专家任务时检查清单中 `mcpServices` 声明的服务与实际工具。缺失、停用或连接失败时，在当前任务的应答区提供配置入口；填写地址或启动命令后选择「连接并继续」，测试通过即自动续接原始任务，无需再次发送。等待配置不占用运行名额，也不会终止其他会话。

可选择「暂时跳过」先完成无需外部服务的部分。此操作只跳过当前提交；下一次提交仍会检查服务。MCP 插件停用时可在卡片内启用，部署方锁定的开关仍由部署配置决定。地址、启动参数及凭据由用户提供，清单不安装服务，也不授予工具调用权限。命令行宿主不提供此桌面交互，应提前配置用户级 MCP。
