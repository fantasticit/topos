/**
 * `@topos/plugin-browser-automation` 的 ESLint 配置。
 *
 * `extends` 共享基座（复杂度 / 行数 / 风格 11 条），再补测试质量门禁与禁占位内容。
 * 没有本包特有的规则：本插件跑在宿主进程里，与其余插件同一套约束。
 */
module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { browser: false, node: true, es2022: true },
  overrides: [
    {
      // 设置页界面跑在浏览器环境里。
      files: ['src/surface/**/*.{ts,tsx}', 'test/surface/**/*.{ts,tsx}'],
      env: { browser: true },
      plugins: ['react', 'react-hooks'],
      extends: ['plugin:react/recommended', 'plugin:react-hooks/recommended'],
      settings: { react: { version: '19.2' } },
      rules: { 'react/react-in-jsx-scope': 'off', 'react/prop-types': 'off' },
    },
    {
      // 测试质量门禁：强断言、不测表现层（与仓库其余包同标准）。
      files: ['test/**/*.test.{ts,tsx}', 'src/**/*.test.ts'],
      plugins: ['topos'],
      rules: {
        'topos/no-weak-test': 'error',
        'topos/no-presentation-assertion': 'error',
      },
    },
    {
      // 禁占位域名 / 邮箱 / 非环回 IP:端口（含注释与字符串）——生产 + 测试同标准。
      files: ['src/**/*.{ts,tsx}', 'test/**/*.{ts,tsx}'],
      plugins: ['topos'],
      rules: { 'topos/no-placeholder-domain': 'error' },
    },
  ],
};
