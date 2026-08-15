'use strict';

/**
 * eslint-plugin-topos 规则的行为测试（RuleTester）。
 * 运行：`node index.test.cjs`（见 package.json 的 test 脚本）。
 *
 * RuleTester.run 在断言失败时抛错，故用 describe/it 直跑的 shim，无需外部测试框架。
 */
const { RuleTester } = require('eslint');
const plugin = require('./index.cjs');

// 让 RuleTester 同步直跑、失败即抛（不依赖 vitest/mocha 全局）。
RuleTester.describe = (_text, fn) => fn();
RuleTester.it = (_text, fn) => fn();
RuleTester.itOnly = (_text, fn) => fn();

const ruleTester = new RuleTester({
  parserOptions: { ecmaVersion: 2022, sourceType: 'module' },
});

ruleTester.run('no-presentation-assertion', plugin.rules['no-presentation-assertion'], {
  valid: [
    // 测行为：断言回调入参 / 状态 / 数据结果——允许
    "it('点击后回调入参正确', () => { expect(onConfirm).toHaveBeenCalledWith({ slot: 'accent1' }); });",
    "it('编辑后状态更新', () => { expect(store.value).toBe('新名称'); });",
    "it('返回结构正确', () => { expect(parse(input)).toEqual({ ok: true }); });",
    // textContent 经 toBe 断言动态计算值——人审灰区，机器规则刻意放行
    "it('进度文案', () => { expect(el.textContent).toBe('2 / 10'); });",
  ],
  invalid: [
    {
      code: "it('颜色对', () => { expect(el).toHaveStyle({ color: 'red' }); });",
      errors: [{ messageId: 'presentation' }],
    },
    {
      code: "it('类名对', () => { expect(el).toHaveClass('active'); });",
      errors: [{ messageId: 'presentation' }],
    },
    {
      code: "it('文案对', () => { expect(el).toHaveTextContent('确定'); });",
      errors: [{ messageId: 'presentation' }],
    },
    {
      // 链式 .not 也要拦
      code: "it('无某类名', () => { expect(el).not.toHaveClass('hidden'); });",
      errors: [{ messageId: 'presentation' }],
    },
  ],
});

ruleTester.run('no-weak-test', plugin.rules['no-weak-test'], {
  valid: [
    "it('有实质断言', () => { expect(sum(1, 2)).toBe(3); });",
    // 零断言（如「调用不抛错」）不在本规则范围
    "it('不抛错', () => { doThing(); });",
    // 含至少一条强断言即放行
    "it('混合断言', () => { expect(x).toBeDefined(); expect(x.id).toBe('a'); });",
  ],
  invalid: [
    {
      code: "it('只验存在', () => { expect(result).toBeDefined(); });",
      errors: [{ messageId: 'weak' }],
    },
    {
      code: "it('全弱断言', () => { expect(a).toBeTruthy(); expect(b).toBeDefined(); });",
      errors: [{ messageId: 'weak' }],
    },
  ],
});

// no-placeholder-domain 需要 JSX 解析（覆盖 JSX 属性值 / JSX 文本）。
const placeholderTester = new RuleTester({
  parserOptions: { ecmaVersion: 2022, sourceType: 'module', ecmaFeatures: { jsx: true } },
});

placeholderTester.run('no-placeholder-domain', plugin.rules['no-placeholder-domain'], {
  valid: [
    // 真实第三方 / 本地 URL：无 @ 且非 example——放行
    "const u = 'https://a.com';",
    // OOXML 命名空间（含 .org，但无 @ 且非 example）——放行，否则全项目 OOXML 常量全红
    "const ns = 'http://schemas.openxmlformats.org/drawingml/2006/main';",
    // 本机环回（唯一豁免）——放行
    "const api = 'http://127.0.0.1:8080/api';",
    // scoped 包名 / 版本号——放行
    "const dep = '@topos/core';",
    // 占位邮箱 / 占位端点——放行
    "const mail = '***@***';",
    "const ep = 'http://ip:port/api';",
    // 注释里的环回地址——放行
    '// 连接本机 127.0.0.1:3000',
  ],
  invalid: [
    {
      code: "const u = 'https://example.com';",
      errors: [{ messageId: 'placeholder' }],
    },
    {
      // 子域同样命中
      code: "const u = 'https://wa.example.org/x';",
      errors: [{ messageId: 'placeholder' }],
    },
    {
      // 占位邮箱（host.com 非 example，仅命中邮箱规则一次）
      code: "const m = 'user@host.com';",
      errors: [{ messageId: 'placeholder' }],
    },
    {
      // 非环回具体 IP:端口
      code: "const a = 'http://10.0.0.1:8080';",
      errors: [{ messageId: 'placeholder' }],
    },
    {
      // 注释内同样拦
      code: '// 详见 example.com 文档',
      errors: [{ messageId: 'placeholder' }],
    },
    {
      // 模板字符串片段
      code: 'const t = `mail ${1} a@b.net`;',
      errors: [{ messageId: 'placeholder' }],
    },
    {
      // JSX 属性值（占位域名）
      code: "const x = <input placeholder='https://example.com' />;",
      errors: [{ messageId: 'placeholder' }],
    },
    {
      // JSX 文本
      code: 'const x = <div>访问 example.com</div>;',
      errors: [{ messageId: 'placeholder' }],
    },
  ],
});

// 跑到这里说明全部用例通过（失败会在上面抛出）。
process.stdout.write('eslint-plugin-topos: all rule tests passed\n');
