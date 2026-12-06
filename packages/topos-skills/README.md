# @topos/skills

随 Topos 分发的第三方预制技能资产。包入口只导出资产目录常量 `BUNDLED_SKILLS_DIR`，没有其它运行时代码，也没有运行时依赖。来源、导入范围、适配差异与验证记录见 [技能目录更新](../../openspec/changes/topos-skill-catalog-refresh/design.md)。

六份技能的正文、脚本、参考资料和四份头像位于 `assets/skills`。`skill.json` 只保留可移植的展示名、简介与相对头像路径，不携带原始安装位置。模型用的名称与说明仍来自 `SKILL.md`。

`@topos/plugin-skill` 通过 `createPresetSkills` 接入本包，再与用户、工作区技能按既有优先级组合。运行时的 `create-topos-plugin` 保留在技能插件包；专家包自带技能不属于这里。

第三方资料不纳入运行时领域无关扫描，也不统一格式化。技能所需的浏览器、账号、API 密钥和 Python/Node 依赖仍遵循各自正文；导入资产不代表已经配置或执行这些外部功能。
