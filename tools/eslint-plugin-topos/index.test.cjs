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

/**
 * no-raw-theme-token 跑在 `.css` 上，因此要换那个只交出空 `Program` 的解析器。
 *
 * 文件名给 `x.css` 不是装饰：规则要按文件名判豁免表，而 RuleTester 的默认文件名
 * 是 `.js`。
 */
const cssTester = new RuleTester({
  parser: require.resolve('./css-parser.cjs'),
});

cssTester.run('no-raw-theme-token', plugin.rules['no-raw-theme-token'], {
  valid: [
    // token 消费处——正是要的写法
    { code: '.a { font-family: var(--font-mono); }', filename: 'a.css' },
    { code: '.a { font-size: var(--fs-sm); }', filename: 'a.css' },
    // **token 定义处**：自定义属性不是 `font-family:`，天然不命中
    { code: ':root { --font-mono: ui-monospace, Menlo, monospace; }', filename: 'tokens.css' },
    // 相对单位跟着 `--type-size` 那个基准走，是对的
    { code: '.a { font-size: 0.92em; }', filename: 'a.css' },
    { code: '.a { font-size: 1.2rem; }', filename: 'a.css' },
    { code: '.a { font-size: inherit; }', filename: 'a.css' },
    { code: '.a { font-family: inherit; }', filename: 'a.css' },
    // 注释里的反例不算——本仓的注释里写满了「此前是 font-size: 14px」这种话
    { code: '/* 此前是 font-size: 14px; */\n.a { font-size: var(--fs-md); }', filename: 'a.css' },
    // 存量豁免表（ratchet，只许缩不许增）
    {
      code: '.a { font-family: ui-monospace, Menlo, monospace; }',
      filename: 'src/markdown.css',
      options: [{ allow: ['src/markdown.css'] }],
    },
  ],
  invalid: [
    {
      code: '.a { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }',
      filename: 'a.css',
      errors: [{ messageId: 'raw' }],
    },
    {
      code: '.a { font-size: 13px; }',
      filename: 'a.css',
      errors: [{ messageId: 'raw' }],
    },
    {
      code: '.a { font-size: 11pt; }',
      filename: 'a.css',
      errors: [{ messageId: 'raw' }],
    },
    {
      // 一份文件里两处，两条都要报——只报第一条的话，改完第一条以为清干净了
      code: '.a { font-family: Menlo, monospace; }\n.b { font-size: 12px; }',
      filename: 'a.css',
      errors: [{ messageId: 'raw' }, { messageId: 'raw' }],
    },
    {
      // 豁免表按路径**后缀**匹配：别的文件不受它的庇护
      code: '.a { font-size: 12px; }',
      filename: 'src/other.css',
      options: [{ allow: ['src/markdown.css'] }],
      errors: [{ messageId: 'raw' }],
    },
  ],
});

/**
 * no-internal-jargon-in-model-text 只看两类位置的字面量：`description:` 与
 * `toolFailure(` 的第二个实参。别处（注释、普通字符串、用户界面文案）出现同一个词不算——
 * 那些不进模型请求。
 */
ruleTester.run(
  'no-internal-jargon-in-model-text',
  plugin.rules['no-internal-jargon-in-model-text'],
  {
    valid: [
      // 只写参数与返回的描述——正是要的写法
      "const t = { name: 'work_create', description: '新建一个工作项。title 必填。' };",
      // 回执只写事实 + 下一步
      "const r = toolFailure('WORK_NOT_FOUND', '工作项不存在。先用 work_query 取当前的树。');",
      // 别的属性名不扫：注释、日志、界面文案里的同一个词不进模型
      "const copy = { title: '宿主配置', hint: '从前这里是另一个入口' };",
      // 注释里的内部词是给开发者看的
      "// 这段描述在装配时由宿主拼上\nconst t = { description: '读取文件。' };",
      // `toolFailure` 的第一个实参是错误码，不扫
      "const r = toolFailure('HOST_UNAVAILABLE', '当前不可用。');",
      // 非字面量不做数据流（刻意宁可漏判）
      'const t = { description: describe(kind) };',
    ],
    invalid: [
      {
        code: "const t = { description: '本次装配没有报数。' };",
        errors: [{ messageId: 'jargon', data: { word: '装配' } }],
      },
      {
        // 模板字面量
        code: 'const t = { description: `这台宿主上有 ${n} 件工具。` };',
        errors: [{ messageId: 'jargon', data: { word: '宿主' } }],
      },
      {
        // `+` 拼接：拼起来之后整段都算
        code: "const t = { description: '读取文件。' + '这不是限制没做好，是接缝没接。' };",
        errors: [
          { messageId: 'jargon', data: { word: '这不是限制' } },
          { messageId: 'jargon', data: { word: '接缝' } },
        ],
      },
      {
        // 字符串键同样算
        code: "const t = { 'description': '以前这里会自动重试。' };",
        errors: [{ messageId: 'jargon', data: { word: '以前' } }],
      },
      {
        // 回执第二个实参
        code: "const r = toolFailure('X', '没有任何机制替你兜底，别让模型经手。');",
        errors: [
          { messageId: 'jargon', data: { word: '没有任何机制' } },
          { messageId: 'jargon', data: { word: '别让模型' } },
        ],
      },
      {
        // 成员调用形态（`tools.toolFailure(...)`）同样算
        code: "const r = core.toolFailure('X', '本进程里没有这项能力。');",
        errors: [{ messageId: 'jargon', data: { word: '本进程' } }],
      },
      {
        // 同一个词出现两次只报一次：报的是"这段文本有这个词"，不是逐字计数
        code: "const t = { description: '曾经如此，曾经也是。' };",
        errors: [{ messageId: 'jargon', data: { word: '曾经' } }],
      },
      {
        // 嵌套的参数描述（schema.properties.x.description）同样是 `description:` 属性
        code: "const s = { properties: { scope: { description: '本项目的根目录。' } } };",
        errors: [{ messageId: 'jargon', data: { word: '本项目' } }],
      },
    ],
  },
);

// 提示词文风门禁的纯函数：md 由各包 vitest 扫，这里只钉住判据本身。
{
  const assert = require('node:assert/strict');
  const copy = require('./prompt-copy-patterns.cjs');
  assert.deepEqual(
    copy.scanColloquial('先摊开，再拍板；再摊开。').map((hit) => hit.word),
    ['摊开', '拍板', '摊开'],
  );
  assert.equal(copy.sectionBodyOf('---\nid: x\norder: 1\n---\n\n## 标题\n'), '## 标题');
  assert.equal(copy.boldCountOf('**甲** 与 **乙**，`**` 不算'), 2);
  // 行内代码与代码块里的 `**` 不算加粗；加粗里套行内代码照算一处。
  assert.equal(copy.boldCountOf('`a ** b` 与 `c ** d`'), 0);
  assert.equal(copy.boldCountOf('前文\n```\nx = 2 ** 3 ** 4\n```\n后文'), 0);
  assert.equal(copy.boldCountOf('**`name` 必须带扩展名**'), 1);
  // 「的活」只抓口语那一种，不误伤「的活动」「的活跃」一类书面语。
  assert.deepEqual(
    copy.scanColloquial('本周的活动与用户的活跃度；手上的活先做完。').map((hit) => hit.index),
    ['本周的活动与用户的活跃度；手上'.length],
  );
  // 再短的节也允许 1 处；1000 字符按 BOLD_PER_KILO_CHARS 折算，向上取整。
  assert.equal(copy.boldBudgetOf('短'), 1);
  assert.equal(copy.boldBudgetOf('字'.repeat(1001)), copy.BOLD_PER_KILO_CHARS + 1);
}

// 跑到这里说明全部用例通过（失败会在上面抛出）。
process.stdout.write('eslint-plugin-topos: all rule tests passed\n');
