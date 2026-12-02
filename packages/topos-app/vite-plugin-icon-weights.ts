import type { Plugin } from 'vite';

/**
 * **图标只保留用得上的粗细。**
 *
 * Phosphor 每个图标的定义文件是一个 `Map`，同时带着 thin / light / regular / bold /
 * fill / duotone 六套路径；按图标 tree-shake 之后，首屏主包里这一项仍有 354 KB
 * （未压缩）。平台图标已迁到 Lucide；此构建优化仅服务仍自带该依赖的插件。
 * 插件现用 regular / fill / bold，构建时把另外三套从定义里剔掉。
 *
 * **剔掉的代价是静默的**：谁写了一个被剔掉的粗细，那个图标渲染成一个空的 `<svg>`，
 * 不报错。所以同一个插件还扫一遍打进包里的每一个源码模块——粗细必须是字面量、且在
 * 保留清单里，否则构建直接失败。加一套粗细，就在 `ICON_WEIGHTS` 里加一项。
 *
 * 用例在 `test/package/icon-weights.test.ts`。
 */
export const ICON_WEIGHTS = ['regular', 'bold', 'fill'] as const;

const ALL_WEIGHTS = ['bold', 'duotone', 'fill', 'light', 'regular', 'thin'];
const DEFINITION = /[\\/]@phosphor-icons[\\/]react[\\/]dist[\\/]defs[\\/][^\\/]+\.es\.js$/;
const ENTRY = /\n {2}\[\n {4}"(\w+)",\n[\s\S]*?\n {2}\](?=,\n {2}\[|\n\]\);)/g;
const OPEN = 'new Map([';
const CLOSE = '\n]);';

/** 从一份图标定义里剔掉保留清单以外的粗细。格式对不上就抛，不静默放过。 */
export function stripIconWeights(code: string): string {
  const entries = [...code.matchAll(ENTRY)];
  const found = entries.map((match) => match[1] ?? '').sort();
  const start = code.indexOf(OPEN);
  const end = code.lastIndexOf(CLOSE);
  if (start < 0 || end < 0 || found.join() !== ALL_WEIGHTS.join()) {
    throw new Error(
      `图标定义的格式与预期不符（找到的粗细：${found.join('、') || '无'}）。` +
        '图标库升级后请核对 vite-plugin-icon-weights.ts 的解析规则。',
    );
  }
  const kept = entries
    .filter((match) => (ICON_WEIGHTS as readonly string[]).includes(match[1] ?? ''))
    .map((match) => match[0]);
  return code.slice(0, start + OPEN.length) + kept.join(',') + code.slice(end);
}

const ATTRIBUTE = /\bweight=(?:"([^"]*)"|'([^']*)'|\{([^{}]*)\})/g;
const PROPERTY = /\bweight:\s*(['"])([^'"]*)\1/g;
const LITERAL = /^\s*(['"])([^'"]*)\1\s*$/;

/**
 * 表达式可能取到的那几个字面量。只认字面量与（可嵌套的）三元：条件部分不算——
 * `route === 'settings' ? 'fill' : 'regular'` 里的 `'settings'` 不是粗细。
 * 认不出来（变量、函数调用）就给 `undefined`，由调用方判违规。
 */
function resultsOf(expression: string): readonly string[] | undefined {
  const literal = LITERAL.exec(expression);
  if (literal !== null) {
    return [literal[2] ?? ''];
  }
  const question = expression.indexOf('?');
  const colon = expression.indexOf(':', question + 1);
  if (question < 0 || colon < 0) {
    return undefined;
  }
  const whenTrue = resultsOf(expression.slice(question + 1, colon));
  const whenFalse = resultsOf(expression.slice(colon + 1));
  return whenTrue === undefined || whenFalse === undefined
    ? undefined
    : [...whenTrue, ...whenFalse];
}

/**
 * 一段源码里违反保留清单的粗细。JSX 属性里必须是字面量（可以是三元里的两个字面量）；
 * 对象里的 `weight: '...'`（`IconContext` 的缺省值）同样要在清单里。
 */
export function iconWeightViolations(code: string): readonly string[] {
  const keep: readonly string[] = ICON_WEIGHTS;
  const violations: string[] = [];
  for (const match of code.matchAll(ATTRIBUTE)) {
    const literal = match[1] ?? match[2];
    if (literal !== undefined) {
      if (!keep.includes(literal)) {
        violations.push(literal);
      }
      continue;
    }
    const expression = match[3] ?? '';
    const results = resultsOf(expression);
    if (results === undefined) {
      violations.push(`{${expression.trim()}}`);
      continue;
    }
    violations.push(...results.filter((item) => !keep.includes(item)));
  }
  for (const match of code.matchAll(PROPERTY)) {
    const value = match[2] ?? '';
    if (!keep.includes(value)) {
      violations.push(value);
    }
  }
  return violations;
}

export function iconWeightsPlugin(): Plugin {
  return {
    name: 'topos-icon-weights',
    enforce: 'pre',
    transform(code, id) {
      if (DEFINITION.test(id)) {
        return { code: stripIconWeights(code), map: null };
      }
      if (/\.[jt]sx$/.test(id) && !id.includes('/node_modules/')) {
        const violations = iconWeightViolations(code);
        if (violations.length > 0) {
          this.error(
            `${id} 用到了构建时被剔掉的图标粗细：${violations.join('、')}。` +
              '请改用 ICON_WEIGHTS 里的一套，或把它加进 vite-plugin-icon-weights.ts 的保留清单。',
          );
        }
      }
      return null;
    },
  };
}
