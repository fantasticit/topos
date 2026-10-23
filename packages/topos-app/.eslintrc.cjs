/**
 * `@topos/app` 的 ESLint 配置。
 *
 * 界面只认 `@topos/core/protocol` 与控制面客户端。禁止引 CLI、host 运行时、
 * Electron、`@ant-design/x` 聊天 SDK，禁止直接碰 node:fs / Tauri fs。
 */
const NO_CLI = '@topos/app 不得 import @topos/cli。';
const NO_HOST = '@topos/app 不得 import @topos/host：界面经 JSON-RPC / 信封访问宿主。';
const NO_CORE_NODE = '@topos/app 只许 import @topos/core/protocol，不得引运行时 Node 入口。';
const NO_FS = '界面进程不得写 AGENT_HOME，也不得直接碰 node:fs / Tauri fs。';
/*
 * **antd 的静态 `message` / `notification` / `Modal.confirm` 不许再出现在 `src` 里。**
 *
 * 它们各自起一棵独立的 React 树，不在 `ConfigProvider` 之下，主题算法因此不作用在它们
 * 身上——暗色档下弹出来的是一份浅色默认值（实测与论证在 `@topos/ui` 的
 * `app-statics.tsx`）。正门是 `appMessage()` / `appModal()` / `appNotification()`，它们
 * 交出挂在根上那一份实例。这条规矩此前只写在注释里，而注释拦不住下一个调用点。
 */
const STATIC_ANTD =
  '别用 antd 的静态 message / notification：它们在 ConfigProvider 之外，拿不到当前主题。改用 appMessage() / appNotification()（@/shared/ui/app-statics.js）。';
const STATIC_MODAL =
  '别用 Modal 的静态方法：它在 ConfigProvider 之外，拿不到当前主题。确认框走 confirmOverlay()，其余走 appModal()。';

module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { browser: true, es2022: true },
  parserOptions: { ecmaFeatures: { jsx: true } },
  settings: { react: { version: '19.2' } },
  overrides: [
    {
      files: ['src/**/*.{ts,tsx}'],
      env: { node: false },
      plugins: ['react', 'react-hooks'],
      extends: ['plugin:react/recommended', 'plugin:react-hooks/recommended'],
      rules: {
        'react/react-in-jsx-scope': 'off',
        'react/prop-types': 'off',
        'no-restricted-imports': [
          'error',
          {
            paths: [
              { name: '@topos/cli', message: NO_CLI },
              { name: '@topos/host', message: NO_HOST },
              { name: '@topos/core', message: NO_CORE_NODE },
              { name: 'node:fs', message: NO_FS },
              { name: 'node:fs/promises', message: NO_FS },
              { name: 'fs', message: NO_FS },
              { name: '@tauri-apps/plugin-fs', message: NO_FS },
              { name: '@ant-design/x', message: '禁止 @ant-design/x；壳件只用 antd。' },
              { name: '@ant-design/x-sdk', message: '禁止 @ant-design/x-sdk。' },
              { name: 'antd', importNames: ['message', 'notification'], message: STATIC_ANTD },
            ],
            patterns: [
              { group: ['@topos/cli', '@topos/cli/*'], message: NO_CLI },
              { group: ['@topos/host', '@topos/host/*'], message: NO_HOST },
              {
                group: ['@ant-design/x', '@ant-design/x/*', '@ant-design/x-sdk'],
                message: '禁止 @ant-design/x。',
              },
              { group: ['node:fs', 'node:fs/*', 'fs', 'fs/*'], message: NO_FS },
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
    {
      files: ['**/*.tsx'],
      plugins: ['react', 'react-hooks'],
      extends: ['plugin:react/recommended', 'plugin:react-hooks/recommended'],
      rules: { 'react/react-in-jsx-scope': 'off', 'react/prop-types': 'off' },
    },
    {
      files: ['test/**/*.test.{ts,tsx}', 'src/**/*.test.{ts,tsx}'],
      plugins: ['topos'],
      rules: {
        'topos/no-weak-test': 'error',
        'topos/no-presentation-assertion': 'error',
      },
    },
    {
      files: ['src/**/*.{ts,tsx}', 'test/**/*.{ts,tsx}'],
      plugins: ['topos'],
      rules: { 'topos/no-placeholder-domain': 'error' },
    },
    /*
     * **样式文件也进 lint。**
     *
     * `control/rules/frontend-theming.md` 第 5 节那几条硬规则此前**一条机检都没有**——那份
     * 文件第 6 节自陈的落地方式是「改样式的 PR 必跑」的两条 grep，全靠人记得跑。
     * 而这一轮刚把 22 处一模一样的等宽字体栈收敛成 `--font-mono`，防它长回来的东西
     * 同样是零。
     *
     * `parser` 交出的是一个**空的 `Program`**（见 `css-parser.cjs`），因此共享基座里
     * 那些基于 AST 的规则在 `.css` 上一条都不会触发。唯一要关掉的是 `max-lines`：
     * 它数的是行数，不看 AST，而 `tokens.css` 有八百行。
     */
    {
      files: ['**/*.css'],
      parser: require.resolve('eslint-plugin-topos/css-parser.cjs'),
      plugins: ['topos'],
      rules: {
        'topos/no-raw-theme-token': [
          'error',
          {
            /*
             * **存量豁免表（ratchet，只许缩不许增）**，与 `max-lines` 那份技术债
             * 登记表同一条规矩。
             *
             * `src/markdown.css` 还剩两处写死的等宽字体栈（行内代码与代码块的标题条）。
             * 它们没在这一轮收编，是因为那个文件此刻正被另一份改动占着——**这是一条
             * 说得出口的欠账，不是一个例外**。收编之后必须把这一行删掉。
             */
            allow: ['src/shared/ui/markdown.css'],
          },
        ],
        'max-lines': 'off',
      },
    },
  ],
};
