/**
 * 跨包共享的 `no-restricted-imports` 条目。
 *
 * 单独成文件而不是写在 `.eslintrc.base.cjs` 里：ESLint 同一条规则的后一块 override 会整块替换前一块，
 * 自带 `no-restricted-imports` 的包要能 `require` 到同一份条目并进自己的块，而 base 配置对象
 * 不允许带自定义顶层键。
 */
const TESTING_SURFACE_PATH = {
  name: '@topos/core/testing',
  message:
    '`@topos/core/testing` 是仓内测试夹具，只许 `test/` 引用；产线代码（`src/`）不得依赖它。',
};

module.exports = { TESTING_SURFACE_PATH };
