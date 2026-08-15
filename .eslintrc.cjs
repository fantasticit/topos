/**
 * 仓库根 ESLint 配置。
 *
 * 只覆盖「不属于任何 package/tools 的仓库根级文件」——`.eslintrc.base.cjs`、
 * `eslint.style-rules.cjs`、`lint-staged.config.mjs` 这一类。各 package 与 `tools/`
 * 都自带 `root: true` 的 `.eslintrc.cjs`，不会级联到此处。
 *
 * 不加本文件时，根级文件在被 lint（`verify-files.mjs` / lint-staged / CI）时会因
 * 「找不到 ESLint 配置」报错并**中断整批校验**——不是漏掉那几个文件，是整批都不跑了。
 */
module.exports = {
  root: true,
  extends: ['./.eslintrc.base.cjs'],
  env: { node: true },
};
