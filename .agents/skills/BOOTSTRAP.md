# Topos 项目级 Skills

`.agents/skills/` 是项目级 skill 的唯一完整正文目录，也是名称与触发描述的唯一来源。Codex
与 Cursor 直接扫描这里；Claude 通过受版本控制的 `.claude/skills/<skill-name>/SKILL.md` 薄
入口发现 skill，再按入口指向读取这里的正文与资源。入口由脚本确定性生成，不保存正文，
也不依赖符号链接或目录联接。

`sumi-*` 生成入口由 `sumi update` 独占维护，由 `sumi update --check` 检查；
Topos 的 `skills:sync` 与 `skills:check` 只处理项目自有技能。

## 新增或修改

1. 只在 `.agents/skills/<skill-name>/` 新建或修改 `SKILL.md`、`references/`、`scripts/`、
   `assets/` 等正文与资源。
2. 新增 skill 或修改 `name` / `description` 后运行
   `pnpm --dir tools skills:sync`；不要手改 `.claude/skills/` 中的生成入口。
3. 不要在 `.cursor/skills/` 或 `.cursor/rules/` 复制 skill 正文；Cursor 直接读取
   `.agents/skills/`，规则目录只保存常规项目规则。
4. 新增或大改 skill 后，使用 `skill-creator` 的 `quick_validate.py` 校验唯一正文，并运行
   `pnpm --dir tools skills:check`。推送涉及三个 skill 路径时，门禁会自动运行组织契约用例。
