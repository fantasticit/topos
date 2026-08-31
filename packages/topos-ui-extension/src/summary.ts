/** 有限、可序列化的摘要表达式；不携带可执行脚本。 */
export type SummarySpec =
  | { readonly kind: 'field'; readonly path: string }
  | {
      readonly kind: 'when';
      readonly path: string;
      readonly equals: string | number | boolean;
      readonly then: SummarySpec;
      readonly else?: SummarySpec;
    }
  | { readonly kind: 'literal'; readonly text: string }
  | { readonly kind: 'firstLine'; readonly value: SummarySpec }
  | { readonly kind: 'count'; readonly path: string; readonly suffix?: string }
  | { readonly kind: 'coalesce'; readonly items: readonly SummarySpec[] }
  | { readonly kind: 'join'; readonly items: readonly SummarySpec[]; readonly separator?: string }
  | {
      readonly kind: 'map';
      readonly value: SummarySpec;
      readonly labels: Readonly<Record<string, string>>;
    }
  | { readonly kind: 'lookup'; readonly namespace: string; readonly value: SummarySpec };

export interface SummaryContext {
  readonly limit?: number;
  readonly lookup?: ((namespace: string, id: string) => string | undefined) | undefined;
}

const SUMMARY_LIMIT = 80;
const MAX_DEPTH = 12;
const MAX_NODES = 64;

function field(input: unknown, path: string): unknown {
  let value = input;
  for (const key of path.split('.')) {
    if (typeof value !== 'object' || value === null || !Object.hasOwn(value, key)) {
      return undefined;
    }
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

function text(value: unknown): string | undefined {
  if (typeof value === 'string') {
    return value.trim() || undefined;
  }
  if (Array.isArray(value)) {
    const first = value.find((one: unknown) => typeof one === 'string' && one.trim() !== '');
    return typeof first === 'string' ? first.trim() : undefined;
  }
  return undefined;
}

function makeEvaluator(input: unknown, context: SummaryContext) {
  let remaining = MAX_NODES;
  const evaluate = (spec: SummarySpec, depth = 0): string | undefined => {
    remaining -= 1;
    if (depth > MAX_DEPTH || remaining < 0) {
      throw new Error('摘要表达式超出计算上限。');
    }
    const read = (child: SummarySpec): string | undefined => evaluate(child, depth + 1);
    switch (spec.kind) {
      case 'when': {
        const branch = field(input, spec.path) === spec.equals ? spec.then : spec.else;
        return branch === undefined ? undefined : read(branch);
      }
      case 'field':
        return text(field(input, spec.path));
      case 'literal':
        return text(spec.text);
      case 'firstLine':
        return firstLine(read(spec.value));
      case 'count': {
        return countText(input, spec);
      }
      case 'coalesce': {
        return firstValue(spec.items, read);
      }
      case 'join':
        return (
          spec.items
            .map(read)
            .filter((one) => one !== undefined)
            .join(spec.separator ?? ' · ') || undefined
        );
      case 'map': {
        const value = read(spec.value);
        if (value === undefined) {
          return undefined;
        }
        return Object.hasOwn(spec.labels, value) ? text(spec.labels[value]) : value;
      }
      case 'lookup': {
        const value = read(spec.value);
        return value === undefined
          ? undefined
          : (text(context.lookup?.(spec.namespace, value)) ?? value);
      }
      default:
        return undefined;
    }
  };
  return evaluate;
}

function firstLine(value: string | undefined): string | undefined {
  return value?.split('\n', 1)[0]?.trim() || undefined;
}

function firstValue(
  items: readonly SummarySpec[],
  read: (spec: SummarySpec) => string | undefined,
): string | undefined {
  for (const item of items) {
    const value = read(item);
    if (value !== undefined) {
      return value;
    }
  }
  return undefined;
}

function countText(
  input: unknown,
  spec: Extract<SummarySpec, { kind: 'count' }>,
): string | undefined {
  const value = field(input, spec.path);
  return Array.isArray(value) ? `${String(value.length)}${spec.suffix ?? ''}` : undefined;
}

/** 损坏的清单、失效查询与超限均返回无摘要，由宿主保留 L0 标题。 */
export function evaluateSummary(
  spec: SummarySpec,
  input: unknown,
  context: SummaryContext = {},
): string | undefined {
  try {
    const value = makeEvaluator(input, context)(spec);
    const limit = context.limit ?? SUMMARY_LIMIT;
    if (value === undefined || value.length <= limit) {
      return value;
    }
    return `${value.slice(0, limit - 1)}…`;
  } catch {
    return undefined;
  }
}
