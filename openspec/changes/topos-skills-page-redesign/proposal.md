# 技能页改版：停用、紧凑卡片与入口收敛

状态：用户已裁决（2026-10-15），进入实现。裁决内容见 design.md §0。

## 缘起

桌面端实测技能页后，用户提出三件事：

1. 所有技能（含内置）可以停用，停用后不进入模型可用的技能清单，可重新启用；用户级技能可以删除。
2. 参照一张技能市场截图改进页面：三列紧凑卡片、大一点的彩色图标、标题与说明各一行、底部元信息、顶部分类页签。
3. 去掉卡片右上角的「+」（用户裁决：「用该技能新建对话」移入卡片「…」菜单顶部）。

## 现状调查（以 `e05493cb5` 为基线）

- 技能页是 `@topos/plugin-skill` 的 `route` 型界面 `skills`，`execution: 'embedded'`（§23.30），入口 `packages/topos-plugin-skill/src/surface/embedded.ts`，实现在 `src/surface/standalone.tsx`（438 行，离 500 行上限很近）与 `standalone.css`；平台没有任何技能特判。
- 技能清单来自三层来源，`workspaceSkillSource()`（`src/runtime.ts`）叠加：工作区 `<ws>/skills` > 用户级 `<home>/skills` > 随包内置（`assets/skills` 与 `@topos/skills`）。每次运行由插件的 `run` 贡献 `skill-runtime`（`src/plugin.ts`）物化：把来源塞进配置口袋（`Skill` 工具读它），并把技能**名称索引**写进模板变量 `skillRoster`，渲染进系统提示词。
- **没有任何启用、停用的概念，也没有持久化位置。** 技能的存在即生效。
- **删除已经存在**：控制方法 `skill.remove`（`src/management-control.ts`）会递归删除用户级或工作区那一层的整个技能目录，内置层抛 `ASSET_NOT_REMOVABLE`；界面上是卡片右上角一枚红色垃圾桶（`danger` 文本按钮，确认走 `OwnedPopconfirm`）。用户看到的「红点」就是它：36px 的热区里一个 17px 的红色图标，紧挨「+」。所以「用户级技能支持删除」不是新能力，而是**让它可发现、让确认说清楚不可恢复**。
- 安装：`skill.install-archive` / `skill.install-dir` 与 `skill_install` 工具，一律落在 `<home>/skills`（`USER_SKILLS_DIRNAME`）。
- 「+」调用 `conversation.create({ prompt: '@skill{name}' })`，由 App 的通用裁决转给 `onCreateConversation`；`skill-mention` 输入变换（`src/external-input.ts`）把 `@skill{}` 解析成正文路径。详情弹窗的页脚已有同一动作的主按钮，「+」与它重复。

## 范围

做：停用/启用（所有来源）、用户级与工作区技能删除的入口与确认重做、卡片与页签重排、去掉「+」、CLI 同步子命令。

不做：专家包自带的命名空间技能（`<专家包>/<技能>`，由专家召唤决定去留）；按工作区各自的停用集；使用量、下载量等一切没有真实数据的指标。

## 结论摘要

- 停用状态存在**用户级** DocStore 文档，按技能名记录；下一轮运行起生效，进行中的一轮不变。
- 清单变化不需要新事件：技能名称索引已经渲染进系统提示词，提示词指纹变化会自动追加一条新的 `system.prompt` 事件。协议零改动。
- 「+」与红色垃圾桶从卡片表面去掉；「用此技能新建对话」进「…」菜单顶部，详情弹窗页脚照留。
- 停用、删除收进卡片底部右侧的「更多」菜单，同一组动作在详情弹窗页脚重复一次（非折叠，是第二入口）。
