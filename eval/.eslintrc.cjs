/**
 * eval 目录的局部规则。
 *
 * 只放开一条：`no-console`。跑分器与报告器是**命令行脚本**，标准输出就是它们的产物；
 * 仓库根的配置已经给 `tools/` 与 `scripts/` 开过同一个口子（见 `.eslintrc.base.cjs`
 * 的 overrides），这里是同一类东西落在另一个目录上。
 *
 * 其余规则一律继承：复杂度、单文件行数、命名、模板字符串等照旧生效。
 */
module.exports = {
  rules: {
    'no-console': 'off',
  },
};
