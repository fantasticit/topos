# 求职猎手

自动搜索匹配职位、智能定制简历、生成结构化投递清单，帮你高效完成从搜索到投递的求职全流程

此包随 `@topos/experts` 分发，由桌面端与命令行宿主自动读取 `expert.json`。在专家目录选择或召唤；团队成员与工具权限由宿主装配。无需另行安装源平台插件。

## 技能与资源

- `job-hunt/job-evaluate`
- `job-hunt/job-resume`
- `job-hunt/job-search`
- `job-hunt/job-validation`

通过 `Skill` 加载技能，并以返回的 `SKILL_ROOT` 定位参考文档与脚本。资源目录只读；中间文件写入工作区 `drafts/`，最终交付放 `out/`。工具是否可用以本轮工具表为准，未配置外部服务时不得声称已经联网、生成媒体或查询到实时数据。

适配范围与来源见 `openspec/changes/topos-import-expert-assets/proposal.md`。

## 可选外部能力

网页查询需要用户配置服务器 ID 为 `search` 的 MCP，成员仅获取已注册的 `mcp__search__*` 工具。未配置时使用用户提供的资料，明确哪些实时事实无法核验。

搜索脚本支持显式 TOPOS_JOB_SEARCH_URL 指向兼容职位搜索服务；Topos 不附带该服务。未配置可改用 search MCP 或用户提供的 JD。Python 脚本需要 requests，链接验证还需要 beautifulsoup4；在工作区虚拟环境安装，不修改资源目录。
