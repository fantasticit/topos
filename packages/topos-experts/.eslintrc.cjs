/**
 * `@topos/experts` 的 ESLint 配置。
 *
 * 与 `@topos/plugin-app-theme` 一字不差：`extends` 共享基座（复杂度 / 行数 / 风格 11 条），
 * 再补两组测试质量门禁与禁占位内容。**没有本包特有的规则**。
 *
 * `assets/` 不在 lint 面上（`lint` 脚本只扫 `src test`），也不该在：那是**照抄进来的
 * 别家正文**，拿本仓的风格规则去审别人的文字，报出来的都是不该由我们处理的问题；
 * 更糟的是 `prettier --write` 会改写模型真正读到的那份字节。同一条已经为
 * `assets/skills/` 立过（`tools/lint-scope.mjs`），本包的资产走的是同一条判据。
 */
module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { browser: false, node: true, es2022: true },
  overrides: [
    {
      // 测试质量门禁：强断言、不测表现层（与仓库其余包同标准）。
      files: ['test/**/*.test.ts', 'src/**/*.test.ts'],
      plugins: ['topos'],
      rules: {
        'topos/no-weak-test': 'error',
        'topos/no-presentation-assertion': 'error',
      },
    },
    {
      // 禁占位域名 / 邮箱 / 非环回 IP:端口（含注释与字符串）——生产 + 测试同标准。
      files: ['src/**/*.ts', 'test/**/*.ts'],
      plugins: ['topos'],
      rules: { 'topos/no-placeholder-domain': 'error' },
    },
  ],
};
