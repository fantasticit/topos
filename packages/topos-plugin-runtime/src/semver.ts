interface Version {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

function parseVersion(value: string): Version | undefined {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/u.exec(value);
  if (match === null) {
    return undefined;
  }
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

function compare(left: Version, right: Version): number {
  return (
    left.major - right.major ||
    left.minor - right.minor ||
    left.patch - right.patch
  );
}

function comparatorMatches(version: Version, comparator: string): boolean {
  const match = /^(>=|<=|>|<|=)?(\d+\.\d+\.\d+)$/u.exec(comparator);
  if (match === null) {
    return false;
  }
  const target = parseVersion(match[2] ?? '');
  if (target === undefined) {
    return false;
  }
  const difference = compare(version, target);
  switch (match[1] ?? '=') {
    case '>':
      return difference > 0;
    case '>=':
      return difference >= 0;
    case '<':
      return difference < 0;
    case '<=':
      return difference <= 0;
    default:
      return difference === 0;
  }
}

function caretMatches(version: Version, floor: Version): boolean {
  if (compare(version, floor) < 0) {
    return false;
  }
  if (floor.major > 0) {
    return version.major === floor.major;
  }
  if (floor.minor > 0) {
    return version.major === 0 && version.minor === floor.minor;
  }
  return version.major === 0 && version.minor === 0 && version.patch === floor.patch;
}

/** 插件依赖使用的确定性 semver 子集：exact、caret、tilde 与 comparator AND。 */
export function satisfiesSemver(versionText: string, range: string): boolean {
  const version = parseVersion(versionText);
  if (version === undefined) {
    return false;
  }
  const normalized = range.trim();
  if (normalized === '*') {
    return true;
  }
  if (normalized.startsWith('^') || normalized.startsWith('~')) {
    const floor = parseVersion(normalized.slice(1));
    if (floor === undefined) {
      return false;
    }
    return normalized.startsWith('^')
      ? caretMatches(version, floor)
      : compare(version, floor) >= 0 &&
          version.major === floor.major &&
          version.minor === floor.minor;
  }
  const comparators = normalized.split(/\s+/u);
  return comparators.length > 0 && comparators.every((one) => comparatorMatches(version, one));
}
