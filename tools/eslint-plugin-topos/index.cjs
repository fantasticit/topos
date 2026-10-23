'use strict';

/**
 * NSlide 本地 ESLint 插件。
 *
 * 规则：
 *  - no-weak-test：测试块里若有断言、但**每一条断言都是「弱断言」**（只验存在性 /
 *    真假 / mock 被调用），判为「没有有意义的断言」并报错。把 control/rules/tdd-workflow.md
 *    「禁止垃圾测试」从散文变成机器检查。
 *  - no-presentation-assertion：禁止单测断言**表现层**（CSS 样式 / 类名 / 渲染文案）。
 *    这类断言不约束业务行为、随样式/文案漂移而误红，是 control/rules/tdd-workflow.md
 *    「别测表现层，要测行为」点名的垃圾来源；视觉回归交给 visual-diff，不在单测里测。
 *
 * 设计取舍（降低误报）：
 *  - 只在「有 ≥1 条断言且全部为弱断言」时报错；零断言的测试（如「调用不抛错」）不报。
 *  - `toHaveBeenCalledWith` / `toHaveBeenLastCalledWith` 不算弱（校验了参数=行为）。
 *  - 误判时可用 `// eslint-disable-next-line topos/no-weak-test` 并写明理由。
 */

/**
 * 「弱断言」只收**几乎从不构成真实行为断言**的 matcher，保持高精度、低误报：
 *  - toBeDefined / toBeTruthy / toBeFalsy：只验存在性 / 松散真假，是垃圾测试的典型标志。
 *
 * 刻意**不**纳入（它们常常就是有意义的断言，纳入会误伤好测试）：
 *  - toBeUndefined / toBeNull：断言「返回 undefined/null」是真实的值契约。
 *  - toHaveBeenCalled / toHaveBeenCalledTimes / toHaveBeenCalledWith：回调 / 事件场景里
 *    「被调用（几次 / 用什么参数）」本身就是核心行为。
 * 宁可漏判，不可错杀——错杀会逼人 churn 好测试，反而制造噪音。
 */
const WEAK_MATCHERS = new Set(['toBeDefined', 'toBeTruthy', 'toBeFalsy']);

const TEST_FNS = new Set(['it', 'test']);

function isTestCall(node) {
  const callee = node.callee;
  if (callee.type === 'Identifier') {
    return TEST_FNS.has(callee.name);
  }
  // it.only / it.skip / test.each(...) 等
  if (callee.type === 'MemberExpression' && callee.object.type === 'Identifier') {
    return TEST_FNS.has(callee.object.name);
  }
  if (
    callee.type === 'CallExpression' &&
    callee.callee.type === 'MemberExpression' &&
    callee.callee.object.type === 'Identifier'
  ) {
    return TEST_FNS.has(callee.callee.object.name); // it.each(table)(name, fn)
  }
  return false;
}

// 沿 callee.object 链回溯，判断这个 CallExpression 是否 expect(...).<...>.matcher(...) 形态。
function expectMatcherName(node) {
  if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') {
    return null;
  }
  const matcher = node.callee.property.type === 'Identifier' ? node.callee.property.name : null;
  let cur = node.callee.object;
  while (cur) {
    if (cur.type === 'CallExpression') {
      if (cur.callee.type === 'Identifier' && cur.callee.name === 'expect') {
        return matcher; // 链根是 expect(...)
      }
      cur = cur.callee;
    } else if (cur.type === 'MemberExpression') {
      cur = cur.object;
    } else {
      return null;
    }
  }
  return null;
}

function collectAssertions(root) {
  const matchers = [];
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node.type !== 'string') {
      continue;
    }
    const m = expectMatcherName(node);
    if (m !== null) {
      matchers.push(m);
    }
    for (const key of Object.keys(node)) {
      if (key === 'parent') {
        continue;
      }
      const child = node[key];
      if (Array.isArray(child)) {
        for (const c of child) {
          if (c && typeof c.type === 'string') {
            stack.push(c);
          }
        }
      } else if (child && typeof child.type === 'string') {
        stack.push(child);
      }
    }
  }
  return matchers;
}

const noWeakTest = {
  meta: {
    type: 'problem',
    docs: { description: '测试必须包含至少一条有意义的断言，不能全是弱断言' },
    schema: [],
    messages: {
      weak: '该测试只有弱断言（{{matchers}}），没有验证任何业务行为。请断言真实的输出/状态，或删除此测试（见 control/rules/tdd-workflow.md 测试质量要求）。',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!isTestCall(node)) {
          return;
        }
        const fn = node.arguments.find(
          (a) => a && (a.type === 'ArrowFunctionExpression' || a.type === 'FunctionExpression'),
        );
        if (!fn || !fn.body) {
          return;
        }
        const matchers = collectAssertions(fn.body);
        if (matchers.length === 0) {
          return; // 零断言（如「调用不抛错」）不在本规则范围
        }
        if (matchers.every((m) => WEAK_MATCHERS.has(m))) {
          context.report({
            node: node.callee,
            messageId: 'weak',
            data: { matchers: [...new Set(matchers)].join(' / ') },
          });
        }
      },
    };
  },
};

/**
 * 表现层 matcher：断言这些等于在测「长什么样」而非「干了什么」。
 *  - toHaveStyle：断言 CSS（颜色 / 布局），control/rules/frontend-theming.md 与 tdd-workflow.md 明令禁止。
 *  - toHaveClass：断言 CSS 类名，样式重构即误红，不约束行为。
 *  - toHaveTextContent：断言渲染出来的静态文案，文案一改就红。
 * 仅收 jest-dom 这三个**语义即表现层**的 matcher，保持零误报：
 * `expect(x.textContent).toBe('2 / 10')` 这类断言「动态计算值的渲染结果」属人审灰区，不机检。
 */
const PRESENTATION_MATCHERS = new Set(['toHaveStyle', 'toHaveClass', 'toHaveTextContent']);

const noPresentationAssertion = {
  meta: {
    type: 'problem',
    docs: { description: '禁止单测断言表现层（CSS 样式 / 类名 / 渲染文案），应断言业务行为' },
    schema: [],
    messages: {
      presentation:
        '禁止在单测断言表现层（{{matcher}}）：CSS 样式 / 类名 / 渲染文案不约束业务行为，且随样式 / 文案漂移而误红。请改为断言状态变化 / 回调入参 / 数据结果；视觉回归交给 visual-diff（见 control/rules/tdd-workflow.md「别测表现层，要测行为」）。',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const m = expectMatcherName(node);
        if (m !== null && PRESENTATION_MATCHERS.has(m)) {
          context.report({
            node: node.callee,
            messageId: 'presentation',
            data: { matcher: m },
          });
        }
      },
    };
  },
};

const { scanText, FIX_HINT } = require('./placeholder-patterns.cjs');

/**
 * no-placeholder-domain：禁止业务代码（含**注释与字符串字面量**）出现可能被误读为
 * 真实域名 / 邮箱的占位符（example.com 等）、`@<可解析域名>` 占位邮箱、非环回具体 IP:端口。
 * 检测逻辑集中在 placeholder-patterns.cjs（与 tools/check-no-placeholder.mjs 共用）。
 * 规范见 control/rules/coding-standards.md §1.8。
 */
const noPlaceholderDomain = {
  meta: {
    type: 'problem',
    docs: { description: '禁止占位域名 / 邮箱 / 非环回 IP:端口（含注释与字符串字面量）' },
    schema: [],
    messages: {
      placeholder: `禁止占位内容（{{hint}}：{{match}}）。${FIX_HINT}`,
    },
  },
  create(context) {
    const sourceCode = context.sourceCode || context.getSourceCode();
    const reportHits = (node, text) => {
      for (const hit of scanText(text)) {
        context.report({
          node,
          messageId: 'placeholder',
          data: { hint: hit.hint, match: hit.match },
        });
      }
    };
    return {
      Literal(node) {
        if (typeof node.value === 'string') {
          reportHits(node, node.value);
        }
      },
      TemplateElement(node) {
        reportHits(node, node.value.raw);
      },
      JSXText(node) {
        reportHits(node, node.value);
      },
      'Program:exit'() {
        for (const comment of sourceCode.getAllComments()) {
          for (const hit of scanText(comment.value)) {
            context.report({
              loc: comment.loc,
              messageId: 'placeholder',
              data: { hint: hit.hint, match: hit.match },
            });
          }
        }
      },
    };
  },
};

const { scanCss } = require('./theme-token-patterns.cjs');

/**
 * no-raw-theme-token：**样式文件里不许写死主题该管的东西**（字体栈、绝对字号）。
 *
 * 它是 `control/rules/frontend-theming.md` 那条「颜色 / 排版只能来自集中 token」的**第一条
 * 机检**——在此之前那份文件第 6 节自陈的落地方式是两条手工 grep，全靠人记得跑。
 *
 * 只在 `.css` 上生效（配置那一侧配一个 `parser`，见 `css-parser.cjs`）。收哪两条、
 * 为什么颜色本轮不收，写在 `theme-token-patterns.cjs` 的头上。
 *
 * `allow` 是一张**存量豁免表**（ratchet，只许缩不许增），按文件路径后缀匹配，
 * 与 `max-lines` 那份技术债登记表同一条规矩：清干净了就把条目删掉。
 */
const noRawThemeToken = {
  meta: {
    type: 'problem',
    docs: { description: '样式里禁止写死字体栈与绝对字号，必须走集中 token' },
    schema: [
      {
        type: 'object',
        properties: { allow: { type: 'array', items: { type: 'string' } } },
        additionalProperties: false,
      },
    ],
    messages: {
      raw: '样式里写死了 {{property}}（{{value}}）：{{hint}}（见 control/rules/frontend-theming.md）。',
    },
  },
  create(context) {
    const filename = (context.filename || context.getFilename() || '').replace(/\\/g, '/');
    const allow = (context.options[0] || {}).allow || [];
    if (allow.some((suffix) => filename.endsWith(suffix))) {
      return {};
    }
    const sourceCode = context.sourceCode || context.getSourceCode();
    // `sourceCode.parserServices` 而不是 `context.parserServices`：后者在 ESLint 9
    // 里没了，而这条规则本来就只在装了自定义解析器的地方跑。
    const positionAt =
      (sourceCode.parserServices || {}).positionAt || (() => ({ line: 1, column: 0 }));
    return {
      Program() {
        for (const hit of scanCss(sourceCode.getText())) {
          context.report({
            loc: positionAt(hit.index),
            messageId: 'raw',
            data: { property: hit.property, value: hit.value, hint: hit.hint },
          });
        }
      },
    };
  },
};

const { scanJargon } = require('./internal-jargon-patterns.cjs');

/**
 * 把一个"静态可知"的字符串表达式折成文本：字符串字面量、模板字面量（插值位置用一个
 * 分隔符顶替，免得两段 quasis 拼出一个本不存在的词）、以及它们之间的 `+` 拼接。
 * 其它形态（变量、函数调用）返回 `undefined`——规则只看字面量，不做数据流。
 * @returns {string | undefined}
 */
function staticTextOf(node) {
  if (!node) {
    return undefined;
  }
  if (node.type === 'Literal') {
    return typeof node.value === 'string' ? node.value : undefined;
  }
  if (node.type === 'TemplateLiteral') {
    return node.quasis.map((quasi) => quasi.value.cooked ?? quasi.value.raw).join('\u0000');
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const left = staticTextOf(node.left);
    const right = staticTextOf(node.right);
    if (left === undefined && right === undefined) {
      return undefined;
    }
    return `${left ?? ''}${right ?? ''}`;
  }
  return undefined;
}

function isDescriptionKey(property) {
  const key = property.key;
  if (property.computed) {
    return false;
  }
  if (key.type === 'Identifier') {
    return key.name === 'description';
  }
  return key.type === 'Literal' && key.value === 'description';
}

function isToolFailureCallee(callee) {
  if (callee.type === 'Identifier') {
    return callee.name === 'toolFailure';
  }
  return (
    callee.type === 'MemberExpression' &&
    callee.property.type === 'Identifier' &&
    callee.property.name === 'toolFailure'
  );
}

/**
 * no-internal-jargon-in-model-text：**模型可见文本里不许出现内部词**。
 *
 * 扫两类位置的字面量（含模板与 `+` 拼接）：
 *  - 对象字面量属性 `description:`——工具与参数描述，逐字进模型的工具表；
 *  - `toolFailure(code, text)` 的第二个实参——拒绝回执，逐字进工具结果。
 *
 * 词表住在 `internal-jargon-patterns.cjs`（与装配矩阵用例共用，那边扫 `prompts/*.md`）。
 * 裁决见 `openspec/changes/topos-prompt-hygiene-and-web-access/design.md` §一 原则 2。
 *
 * 只扫字面量不做数据流：一段描述先存进常量再引用的写法这里看不见，但那种写法在本仓
 * 的工具定义里不是主流；宁可漏判，不为覆盖它去猜变量的取值。确属必要的用法（例如
 * 一个确实叫"宿主"的面向用户概念）用 `eslint-disable-next-line` 逐处放行并写明理由。
 */
const noInternalJargonInModelText = {
  meta: {
    type: 'problem',
    docs: { description: '模型可见文本（工具描述 / 拒绝回执）里禁止出现内部词' },
    schema: [],
    messages: {
      jargon:
        '模型可见文本里出现内部词「{{word}}」。工具描述与回执只写现状、参数与下一步，不写内部概念 / 理由 / 变迁（见 openspec/changes/topos-prompt-hygiene-and-web-access/design.md §一 原则 2）。确属必要时逐处 eslint-disable 并写明理由。',
    },
  },
  create(context) {
    const report = (node) => {
      const text = staticTextOf(node);
      if (text === undefined) {
        return;
      }
      const words = new Set(scanJargon(text).map((hit) => hit.word));
      for (const word of words) {
        context.report({ node, messageId: 'jargon', data: { word } });
      }
    };
    return {
      Property(node) {
        if (isDescriptionKey(node)) {
          report(node.value);
        }
      },
      CallExpression(node) {
        if (isToolFailureCallee(node.callee)) {
          report(node.arguments[1]);
        }
      },
    };
  },
};

module.exports = {
  rules: {
    'no-weak-test': noWeakTest,
    'no-presentation-assertion': noPresentationAssertion,
    'no-placeholder-domain': noPlaceholderDomain,
    'no-raw-theme-token': noRawThemeToken,
    'no-internal-jargon-in-model-text': noInternalJargonInModelText,
  },
};
