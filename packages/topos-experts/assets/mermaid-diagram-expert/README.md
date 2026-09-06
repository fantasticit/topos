# 绘灵

将自然语言转化为专业级Mermaid图表，支持6种图表类型、15种主题配色，秒级渲染出版级SVG与ASCII可视化

此包随 `@topos/experts` 分发，由桌面端与命令行宿主自动读取 `expert.json`。在专家目录选择或召唤；团队成员与工具权限由宿主装配。无需另行安装源平台插件。

## 技能与资源

- `mermaid-diagram-expert/mermaid-render`

通过 `Skill` 加载技能，并以返回的 `SKILL_ROOT` 定位参考文档与脚本。资源目录只读；中间文件写入工作区 `drafts/`，最终交付放 `out/`。工具是否可用以本轮工具表为准，未配置外部服务时不得声称已经联网、生成媒体或查询到实时数据。

适配范围与来源见 `openspec/changes/topos-import-expert-assets/proposal.md`。

## 渲染环境

需要 Node.js 与 npm。通过 Skill 获得 SKILL_ROOT 后，在 macOS/Linux 执行 `bash "$SKILL_ROOT/scripts/setup.sh" drafts/mermaid-render`。Windows 可用 PowerShell 将该 scripts 目录的 `.js` 与 `package.json` 复制到 `drafts/mermaid-render`，进入副本执行 `npm install --ignore-scripts --no-audit --no-fund`，然后用 `node` 执行同一套脚本。不要在随包目录直接安装依赖。
