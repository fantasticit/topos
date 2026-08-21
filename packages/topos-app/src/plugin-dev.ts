/**
 * 「开发插件」这个入口装载的那一份技能。
 *
 * **写成一个具名常量而不是散在两处的字面量**：它同时是插件页那个按钮交出去的东西、
 * 与包自带技能目录里那一份的名字（`@topos/plugin-skill/assets/skills/`）。两处各写
 * 一遍的下场是改名之后按钮照常摆着、点下去插进去的芯片装载不到任何技能——**不响**。
 */
export const PLUGIN_DEV_SKILL = 'create-topos-plugin';
