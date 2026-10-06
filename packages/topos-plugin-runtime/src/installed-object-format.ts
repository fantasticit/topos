export interface InstalledObjectSealV1 {
  readonly version: 1;
  readonly digest: string;
}

export interface InstalledObjectTarget {
  readonly platform: string;
  readonly arch: string;
  readonly nodeVersion: string;
  readonly modulesAbi: string;
}

export interface InstalledObjectSealV2 {
  readonly version: 2;
  readonly algorithm: 'topos.installed-object.v2';
  readonly objectDigest: string;
  readonly rootPackageDigest: string;
  readonly closureDigest: string;
  readonly resolutionReceiptDigest: string;
  readonly target: InstalledObjectTarget;
}

export type InstalledObjectSeal = InstalledObjectSealV1 | InstalledObjectSealV2;

export type InstalledSealedObjectReference = Readonly<
  Pick<
    InstalledObjectSealV2,
    'objectDigest' | 'rootPackageDigest' | 'closureDigest' | 'resolutionReceiptDigest' | 'target'
  >
>;

const digestPattern = /^sha256:[0-9a-f]{64}$/u;
const modulesAbiPattern = /^[1-9][0-9]*$/u;

function recordOf(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Installed object seal must be a JSON object.');
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError('Installed object seal must be a plain object.');
  }
  return value as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): void {
  const actual = Object.keys(value).sort();
  const allowed = [...expected].sort();
  if (actual.length !== allowed.length || actual.some((key, index) => key !== allowed[index])) {
    throw new TypeError('Installed object seal contains missing or unknown fields.');
  }
}

function digestOf(value: unknown): string {
  if (typeof value !== 'string' || !digestPattern.test(value)) {
    throw new TypeError('Installed object seal contains an invalid digest.');
  }
  return value;
}

function targetStringOf(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.trim() !== value ||
    value.includes('\0')
  ) {
    throw new TypeError('Installed object seal contains an invalid target field.');
  }
  return value;
}

function targetOf(value: unknown): InstalledObjectTarget {
  const target = recordOf(value);
  exactKeys(target, ['platform', 'arch', 'nodeVersion', 'modulesAbi']);
  const modulesAbi = targetStringOf(target.modulesAbi);
  if (!modulesAbiPattern.test(modulesAbi)) {
    throw new TypeError('Installed object seal contains an invalid modules ABI.');
  }
  return Object.freeze({
    platform: targetStringOf(target.platform),
    arch: targetStringOf(target.arch),
    nodeVersion: targetStringOf(target.nodeVersion),
    modulesAbi,
  });
}

function v1Of(value: Record<string, unknown>): InstalledObjectSealV1 {
  exactKeys(value, ['version', 'digest']);
  return Object.freeze({ version: 1, digest: digestOf(value.digest) });
}

function v2Of(value: Record<string, unknown>): InstalledObjectSealV2 {
  exactKeys(value, [
    'version',
    'algorithm',
    'objectDigest',
    'rootPackageDigest',
    'closureDigest',
    'resolutionReceiptDigest',
    'target',
  ]);
  if (value.algorithm !== 'topos.installed-object.v2') {
    throw new TypeError('Installed object seal contains an unsupported algorithm.');
  }
  return Object.freeze({
    version: 2,
    algorithm: value.algorithm,
    objectDigest: digestOf(value.objectDigest),
    rootPackageDigest: digestOf(value.rootPackageDigest),
    closureDigest: digestOf(value.closureDigest),
    resolutionReceiptDigest: digestOf(value.resolutionReceiptDigest),
    target: targetOf(value.target),
  });
}

export function parseInstalledObjectSeal(source: string): InstalledObjectSeal {
  let decoded: unknown;
  try {
    decoded = JSON.parse(source);
  } catch {
    throw new TypeError('Installed object seal is not valid JSON.');
  }
  const value = recordOf(decoded);
  let seal: InstalledObjectSeal;
  if (value.version === 1) {
    seal = v1Of(value);
  } else if (value.version === 2) {
    seal = v2Of(value);
  } else {
    throw new TypeError('Installed object seal version is unsupported.');
  }
  if (JSON.stringify(seal) !== source) {
    throw new TypeError('Installed object seal bytes are not canonical.');
  }
  return seal;
}

export function encodeInstalledObjectSeal(value: unknown): string {
  return JSON.stringify(
    typeof value === 'object' && value !== null && Reflect.get(value, 'version') === 1
      ? v1Of(recordOf(value))
      : v2Of(recordOf(value)),
  );
}
