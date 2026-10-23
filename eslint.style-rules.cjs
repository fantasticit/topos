/**
 * NSlide 代码风格 ESLint 规则片段（唯一来源）。
 * 对应 control/rules/coding-standards.md「代码风格」11 条。
 * 被根 .eslintrc.base.cjs 引用，各包通过 extends 间接生效。
 */

/** 风格 + 轻量逻辑规则（业务/库代码强制） */
const styleRules = {
  curly: ['error', 'all'],
  'prefer-template': 'error',
  'no-nested-ternary': 'error',
  'no-var': 'error',
  'prefer-const': 'error',
  'no-implicit-coercion': 'error',
  'no-lonely-if': 'error',
  'prefer-arrow-callback': ['error', { allowNamedFunctions: true, allowUnboundThis: false }],
  'keyword-spacing': 'error',
  'space-before-blocks': 'error',
  'space-infix-ops': 'error',
  'object-curly-spacing': ['error', 'always'],
  'array-bracket-spacing': ['error', 'never'],
  'comma-spacing': 'error',
  'key-spacing': ['error', { beforeColon: false, afterColon: true }],
  'no-console': 'error',
};

/** 字符串引号：Prettier singleQuote 已处理，此处为未接 Prettier 的场景兜底 */
const quoteRule = {
  quotes: ['error', 'single', { avoidEscape: true, allowTemplateLiterals: true }],
};

/** 测试、脚本、CLI 入口允许 console */
const consoleOff = {
  'no-console': 'off',
};

module.exports = { styleRules, quoteRule, consoleOff };
