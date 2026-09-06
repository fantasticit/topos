# 工程保障团队

由工程总监领导的 5 人工程专家团队：代码审查师（安全/性能/正确性）、架构师（系统设计/ADR）、SRE 工程师（事故响应/部署）、测试专家（测试策略/覆盖率）和技术文档师（文档/Runbook）。处理从代码审查到事故响应的复杂工程工作流。

此包随 `@topos/experts` 分发，由桌面端与命令行宿主自动读取 `expert.json`。在专家目录选择或召唤；团队成员与工具权限由宿主装配。无需另行安装源平台插件。

## 技能与资源

- `engineering-assurance-team/engineering-playbook`

通过 `Skill` 加载技能，并以返回的 `SKILL_ROOT` 定位参考文档与脚本。资源目录只读；中间文件写入工作区 `drafts/`，最终交付放 `out/`。工具是否可用以本轮工具表为准，未配置外部服务时不得声称已经联网、生成媒体或查询到实时数据。

适配范围与来源见 `openspec/changes/topos-import-expert-assets/proposal.md`。
