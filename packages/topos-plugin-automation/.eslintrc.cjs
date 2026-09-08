/**
 * `@topos/plugin-automation` 的 ESLint 配置。
 *
 * 与其余插件包同一形态：`extends` 共享基座（复杂度 / 行数 / 风格 11 条）+ 两组测试
 * 质量门禁 + 禁占位内容。**本包多一条别处没有的**，见下。
 *
 * ## `.` 入口的护栏：三条，机检不是约定
 *
 * 本包切两个入口（`design.md` §3）：`.` 那一半（形状、触发判定、文档校验、错过窗口
 * 推导）要能被**跑在 webview 里的 `@topos/app`** 引到，`./node` 那一半（存储、调度
 * 循环、时区读取）不必。
 *
 * 让 `.` 保持浏览器安全的唯一办法是机检——**"记得别引 `node:`" 这种约定守不住**，
 * 而且它坏掉的时候不报错：Vite 会把 `node:fs` externalize，一路编译通过，等到运行
 * 时才炸在用户屏幕上。`@topos/doctor` 是本仓唯一一个把这件事做对了的先例，它成立
 * 靠的是"对 `@topos/core` 全部走 `import type`，编译后一行 import 都不剩"。
 *
 * 于是三条：
 *
 *  1. **`src/**` 禁 `node:` 内置**——`./node` 那一半单独放行（见下面第二个 override）。
 *  2. **`@topos/core` 根入口只许 `import type`**。它自己第一句就写着"本入口是运行时
 *     入口（Node），浏览器侧请引 `@topos/core/protocol`"，那棵树里 `node:fs` 遍地。
 *     本包要的 `DocKey` 是 `export type DocKey = string`，类型擦除后零残留。
 *  3. **需要「值」时只许引 `@topos/core/protocol`**。`task-doc.ts` 要的 `SUMMON_KINDS`
 *     是 `as const` 数组、是个值，`import type` 引不了它；而那个子入口自陈"零运行时
 *     依赖、只有类型与纯函数"，且已有 ESLint 与目录扫描双重强制守着。
 *
 * 初稿的护栏只有第 2 条，而那一条会把 `task-doc.ts` 当场挡死（`SUMMON_KINDS` 是值
 * 不是类型）——**一条比它要挡的东西还窄的规矩，既挡不住也放不过**。
 */
const NO_NODE_IN_BROWSER_HALF =
  '`.` 入口要被 webview 里的 @topos/app 引到，不得依赖 node: 内置。' +
  '需要文件系统 / 时区读取的东西请放进 src/node/（它由 ./node 子入口转出）。';

const CORE_ROOT_TYPE_ONLY =
  '@topos/core 根入口是 Node 运行时入口（它自己的文件头这么写），值导入会把 node:fs ' +
  '拖进 webview。只许 `import type`；需要值时引 @topos/core/protocol。';

module.exports = {
  root: true,
  extends: ['../../.eslintrc.base.cjs'],
  env: { browser: false, node: true, es2022: true },
  overrides: [
    {
      files: ['src/surface/**/*.{ts,tsx}'],
      env: { browser: true },
      plugins: ['react', 'react-hooks'],
      extends: ['plugin:react/recommended', 'plugin:react-hooks/recommended'],
      settings: { react: { version: '19.2' } },
      rules: {
        'react/react-in-jsx-scope': 'off',
        'react/prop-types': 'off',
        'no-restricted-imports': [
          'error',
          { patterns: ['@topos/app*', '@topos/host*', '@topos/cli*', 'node:*'] },
        ],
      },
    },
    { files: ['test/surface-setup.ts'], env: { browser: true } },

    {
      /*
       * **浏览器安全的那一半。** `src/node/**` 在下一条里被放行回来——写成"全禁 +
       * 局部放行"而不是"只禁某几个目录"，是因为前者对**新增的文件**默认是安全的：
       * 有人在 `src/` 下新建一个文件并引 `node:fs`，这里当场红；后者要等有人记得
       * 把新目录加进名单。
       */
      files: ['src/**/*.ts'],
      excludedFiles: ['src/node/**/*.ts'],
      plugins: ['@typescript-eslint'],
      rules: {
        /*
         * **两条规则，不是一条。** `allowTypeImports` 只有 typescript-eslint 那个
         * 扩展版认得（基础规则的 schema 直接判非法，实测报
         * `should NOT have additional properties`）；而 `node:*` 那条不需要它，
         * 照 core 的 D1 原样写在基础规则上，与全仓保持同一形态。
         */
        'no-restricted-imports': [
          'error',
          { patterns: [{ group: ['node:*'], message: NO_NODE_IN_BROWSER_HALF }] },
        ],
        '@typescript-eslint/no-restricted-imports': [
          'error',
          {
            paths: [{ name: '@topos/core', message: CORE_ROOT_TYPE_ONLY, allowTypeImports: true }],
          },
        ],
      },
    },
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
