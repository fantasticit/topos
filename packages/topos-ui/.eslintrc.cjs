/**
 * `@topos/ui` 的 ESLint 配置。
 *
 * **antd 的静态 `message` / `notification` / `Modal.confirm` 不许再出现在业务代码里。**
 * 它们各自起一棵独立的 React 树，拿不到 `ConfigProvider` 的主题——暗色档下弹出来的是
 * 一份浅色默认值（实测与论证在 `src/shared/ui/app-statics.tsx`）。正门是 `appMessage()`
 * / `appModal()` / `appNotification()`。这条规矩此前只写在注释里，而注释拦不住下一个
 * 调用点。
 */
const STATIC_ANTD =
  '别用 antd 的静态 message / notification：它们在 ConfigProvider 之外，拿不到当前主题。改用 appMessage() / appNotification()（shared/ui/app-statics.tsx）。';
const STATIC_MODAL =
  '别用 Modal 的静态方法：它在 ConfigProvider 之外，拿不到当前主题。确认框走 confirmOverlay()，其余走 appModal()。';

module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { browser: true },
  rules: {
    'no-restricted-imports': [
      'error',
      { patterns: ['@topos/app*', '@topos/host*', '@topos/cli*', 'node:*'] },
    ],
  },
  overrides: [
    {
      /*
       * **用例可以引 node 内建。** `node:*` 那道闸守的是**发出去的产物**——这个包跑在
       * webview 里，`node:fs` 进了 bundle 就是一次运行时崩溃。用例不进产物，而
       * 扫描式守卫（`test/package/user-facing-agent-copy.test.ts`）要读盘才做得了事。
       *
       * **只放开 `node:*` 这一条**，跨包那三个前缀照样拦着：用例引 `@topos/app`
       * 会让这个包的测试面建立在它的消费者上，而那是反过来的。
       */
      files: ['test/**/*.{ts,tsx}'],
      rules: {
        'no-restricted-imports': [
          'error',
          { patterns: ['@topos/app*', '@topos/host*', '@topos/cli*'] },
        ],
      },
    },
    {
      files: ['src/**/*.{ts,tsx}'],
      // 退化那一路住在这里，它必须拿得到静态方法本身。
      excludedFiles: ['src/shared/ui/app-statics.tsx'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: ['@topos/app*', '@topos/host*', '@topos/cli*', 'node:*'],
            paths: [
              { name: 'antd', importNames: ['message', 'notification'], message: STATIC_ANTD },
            ],
          },
        ],
        'no-restricted-syntax': [
          'error',
          {
            selector:
              "CallExpression > MemberExpression[object.name='Modal'][property.name=/^(confirm|info|success|error|warning)$/]",
            message: STATIC_MODAL,
          },
        ],
      },
    },
  ],
};
