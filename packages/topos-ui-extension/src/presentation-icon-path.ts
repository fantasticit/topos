const ARITY: Readonly<Record<string, number>> = {
  M: 2,
  L: 2,
  H: 1,
  V: 1,
  C: 6,
  S: 4,
  Q: 4,
  T: 2,
  A: 7,
  Z: 0,
};
const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;

function validArguments(command: string, args: string): boolean {
  const arity = ARITY[command];
  if (arity === undefined) {
    return false;
  }
  if (/^\s*,|,\s*,|,\s*$/.test(args)) {
    return false;
  }
  const tokens = args.match(NUMBER) ?? [];
  if (args.replace(NUMBER, '').replace(/[\s,]/g, '') !== '') {
    return false;
  }
  if (arity === 0) {
    return tokens.length === 0;
  }
  const values = tokens.map(Number);
  if (
    values.length === 0 ||
    values.length % arity !== 0 ||
    values.some((value) => !Number.isFinite(value) || Math.abs(value) > 1_000_000)
  ) {
    return false;
  }
  if (command === 'A') {
    for (let i = 0; i < values.length; i += 7) {
      if (
        (values[i] ?? -1) < 0 ||
        (values[i + 1] ?? -1) < 0 ||
        ![0, 1].includes(values[i + 3] ?? -1) ||
        ![0, 1].includes(values[i + 4] ?? -1)
      ) {
        return false;
      }
    }
  }
  return true;
}

/** 有界 SVG path 子集：显式命令 + 成组参数；不解析 XML、CSS 或可执行值。 */
export function validPresentationIconPath(path: unknown): path is string {
  if (typeof path !== 'string' || path.length > 4096 || !/^\s*[Mm]/.test(path)) {
    return false;
  }
  const segments = [...path.matchAll(/([MmLlHhVvCcSsQqTtAaZz])([^MmLlHhVvCcSsQqTtAaZz]*)/g)];
  return (
    segments.length > 0 &&
    segments.every((segment) => validArguments((segment[1] ?? '').toUpperCase(), segment[2] ?? ''))
  );
}
