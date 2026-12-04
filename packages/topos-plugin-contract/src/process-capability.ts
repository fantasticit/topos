import {
  PluginManifestError,
  type PluginProtocolVersion,
  type ProcessCapabilityRequestV1,
  type ProcessCwdKindV1,
  type ProcessExecutableRequestV1,
  type ProcessHealthV1,
  type ProcessPermissionsV1,
  type ProcessSha256Digest,
  type ProcessSignalV1,
} from './types.js';

const REQUEST_KEYS = ['id', 'version', 'requestId', 'executables'] as const;
const PACKAGED_KEYS = ['id', 'source', 'path', 'sha256', 'permissions'] as const;
const SYSTEM_KEYS = [
  'id',
  'source',
  'commandNames',
  'userSelected',
  'binding',
  'permissions',
] as const;
const BINDINGS = ['content', 'entry'] as const;

/**
 * system 程序声明授权绑定方式（`binding`）引入的最低协议次版本。1.16、1.17 已被并行的未合并
 * 分支占用，这里取 1.18；与那些分支协调，后合者顺延。
 */
export const PROCESS_ENTRY_BINDING_MIN_PROTOCOL: PluginProtocolVersion = Object.freeze({
  major: 1,
  minor: 18,
});
const PERMISSION_KEYS = [
  'pty',
  'args',
  'env',
  'cwd',
  'network',
  'gui',
  'signals',
  'readyDeadlineMs',
  'health',
  'restart',
] as const;
const CWD_KINDS = ['user-home', 'workspace', 'plugin-data', 'user-selected'] as const;
const SIGNALS = ['terminate', 'interrupt', 'kill'] as const;
const HEALTH = ['none', 'process', 'owner-probe'] as const;

function fail(message: string): never {
  throw new PluginManifestError(message);
}

function objectOf(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail(`${name} 必须是对象。`);
  }
  return value as Record<string, unknown>;
}

function rejectUnknown(
  value: Readonly<Record<string, unknown>>,
  allowed: readonly string[],
  name: string,
): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    fail(`${name} 含未知字段：${unknown.join('、')}。`);
  }
}

function textOf(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '' || value.includes('\0')) {
    return fail(`${name} 必须是不含 NUL 的非空字符串。`);
  }
  return value;
}

function booleanOf(value: unknown, name: string): boolean {
  return typeof value === 'boolean' ? value : fail(`${name} 必须是布尔值。`);
}

function countOf(value: unknown, name: string): number {
  return Number.isSafeInteger(value) && Number(value) >= 0
    ? Number(value)
    : fail(`${name} 必须是非负安全整数。`);
}

function arrayOf(value: unknown, name: string): readonly unknown[] {
  return Array.isArray(value) ? value : fail(`${name} 必须是数组。`);
}

function uniqueTextsOf(value: unknown, name: string): readonly string[] {
  const values = arrayOf(value, name).map((item, index) => textOf(item, `${name}[${index}]`));
  if (new Set(values).size !== values.length) {
    return fail(`${name} 不得重复。`);
  }
  return Object.freeze(values);
}

function membersOf<const T extends readonly string[]>(
  value: unknown,
  choices: T,
  name: string,
): readonly T[number][] {
  const values = uniqueTextsOf(value, name);
  if (values.some((item) => !choices.includes(item))) {
    return fail(`${name} 只能包含 ${choices.join('、')}。`);
  }
  return values as readonly T[number][];
}

function memberOf<const T extends readonly string[]>(
  value: unknown,
  choices: T,
  name: string,
): T[number] {
  const text = textOf(value, name);
  return choices.includes(text)
    ? (text as T[number])
    : fail(`${name} 必须是 ${choices.join('、')}。`);
}

export function parseProcessPermissionsV1(
  value: unknown,
  name = 'processPermissions',
): ProcessPermissionsV1 {
  const raw = objectOf(value, name);
  rejectUnknown(raw, PERMISSION_KEYS, name);
  const args = objectOf(raw.args, `${name}.args`);
  rejectUnknown(args, ['fixedPrefixes', 'allowTrailing', 'maxCount', 'maxBytes'], `${name}.args`);
  const fixedPrefixes = Object.freeze(
    arrayOf(args.fixedPrefixes, `${name}.args.fixedPrefixes`).map((prefix, index) =>
      Object.freeze(
        arrayOf(prefix, `${name}.args.fixedPrefixes[${index}]`).map((item, itemIndex) =>
          typeof item === 'string' && !item.includes('\0')
            ? item
            : fail(`${name}.args.fixedPrefixes[${index}][${itemIndex}] 必须是不含 NUL 的字符串。`),
        ),
      ),
    ),
  );
  const env = objectOf(raw.env, `${name}.env`);
  rejectUnknown(env, ['inheritKeys', 'literalKeys', 'secretSlots'], `${name}.env`);
  const cwd = objectOf(raw.cwd, `${name}.cwd`);
  rejectUnknown(cwd, ['kinds'], `${name}.cwd`);
  const restart = objectOf(raw.restart, `${name}.restart`);
  rejectUnknown(restart, ['maxAttempts', 'windowMs'], `${name}.restart`);
  return Object.freeze({
    args: Object.freeze({
      fixedPrefixes,
      allowTrailing: booleanOf(args.allowTrailing, `${name}.args.allowTrailing`),
      maxCount: countOf(args.maxCount, `${name}.args.maxCount`),
      maxBytes: countOf(args.maxBytes, `${name}.args.maxBytes`),
    }),
    env: Object.freeze({
      inheritKeys: uniqueTextsOf(env.inheritKeys, `${name}.env.inheritKeys`),
      literalKeys: uniqueTextsOf(env.literalKeys, `${name}.env.literalKeys`),
      secretSlots: uniqueTextsOf(env.secretSlots, `${name}.env.secretSlots`),
    }),
    cwd: Object.freeze({
      kinds: membersOf(cwd.kinds, CWD_KINDS, `${name}.cwd.kinds`) as readonly ProcessCwdKindV1[],
    }),
    ...(raw.pty === undefined ? {} : { pty: booleanOf(raw.pty, `${name}.pty`) }),
    network: booleanOf(raw.network, `${name}.network`),
    gui: booleanOf(raw.gui, `${name}.gui`),
    signals: membersOf(raw.signals, SIGNALS, `${name}.signals`) as readonly ProcessSignalV1[],
    readyDeadlineMs: countOf(raw.readyDeadlineMs, `${name}.readyDeadlineMs`),
    health: memberOf(raw.health, HEALTH, `${name}.health`) as ProcessHealthV1,
    restart: Object.freeze({
      maxAttempts: countOf(restart.maxAttempts, `${name}.restart.maxAttempts`),
      windowMs: countOf(restart.windowMs, `${name}.restart.windowMs`),
    }),
  });
}

function packagePathOf(value: unknown, name: string): string {
  const path = textOf(value, name);
  const segments = path.split('/');
  if (
    path.startsWith('/') ||
    path.includes('\\') ||
    /^[A-Za-z]:/u.test(path) ||
    segments.some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    return fail(`${name} 必须位于插件包根内。`);
  }
  return path;
}

function digestOf(value: unknown, name: string): ProcessSha256Digest {
  const digest = textOf(value, name);
  return /^sha256:[a-f0-9]{64}$/u.test(digest)
    ? (digest as ProcessSha256Digest)
    : fail(`${name} 必须是 sha256 摘要。`);
}

function commandNamesOf(value: unknown, name: string): readonly string[] {
  const names = uniqueTextsOf(value, name);
  if (
    names.some((item) => item.includes('/') || item.includes('\\') || item === '.' || item === '..')
  ) {
    return fail(`${name} 只能包含裸命令名。`);
  }
  return names;
}

function executableOf(value: unknown, name: string): ProcessExecutableRequestV1 {
  const raw = objectOf(value, name);
  const id = textOf(raw.id, `${name}.id`);
  if (raw.source === 'packaged') {
    rejectUnknown(raw, PACKAGED_KEYS, name);
    return Object.freeze({
      id,
      source: 'packaged',
      path: packagePathOf(raw.path, `${name}.path`),
      sha256: digestOf(raw.sha256, `${name}.sha256`),
      permissions: parseProcessPermissionsV1(raw.permissions, `${name}.permissions`),
    });
  }
  if (raw.source === 'system') {
    rejectUnknown(raw, SYSTEM_KEYS, name);
    const commandNames = commandNamesOf(raw.commandNames, `${name}.commandNames`);
    if (raw.userSelected !== undefined && raw.userSelected !== true) {
      return fail(`${name}.userSelected 只能是 true。`);
    }
    if (commandNames.length === 0 && raw.userSelected !== true) {
      return fail(`${name} 的空命令集必须显式声明 userSelected。`);
    }
    return Object.freeze({
      id,
      source: 'system',
      commandNames,
      ...(raw.userSelected === true ? { userSelected: true as const } : {}),
      ...(raw.binding === undefined
        ? {}
        : { binding: memberOf(raw.binding, BINDINGS, `${name}.binding`) }),
      permissions: parseProcessPermissionsV1(raw.permissions, `${name}.permissions`),
    });
  }
  return fail(`${name}.source 必须是 packaged 或 system。`);
}

function requestOf(value: unknown, index: number): ProcessCapabilityRequestV1 {
  const name = `toposPlugin.runtime.nativeCapabilities[${index}]`;
  const raw = objectOf(value, name);
  rejectUnknown(raw, REQUEST_KEYS, name);
  if (raw.id !== 'process' || raw.version !== 1) {
    return fail(`${name} 只接受 process capability v1。`);
  }
  const executables = Object.freeze(
    arrayOf(raw.executables, `${name}.executables`).map((item, executableIndex) =>
      executableOf(item, `${name}.executables[${executableIndex}]`),
    ),
  );
  if (new Set(executables.map(({ id }) => id)).size !== executables.length) {
    return fail(`${name}.executables 的 id 不得重复。`);
  }
  return Object.freeze({
    id: 'process',
    version: 1,
    requestId: textOf(raw.requestId, `${name}.requestId`),
    executables,
  });
}

/** 用了 `binding` 却声称低于引入版本的清单当场报错（旧宿主读到新键会按未知字段拒收）。 */
export function assertProcessBindingProtocol(
  protocol: PluginProtocolVersion,
  requests: readonly ProcessCapabilityRequestV1[],
): void {
  const floor = PROCESS_ENTRY_BINDING_MIN_PROTOCOL;
  const used = requests.some((request) =>
    request.executables.some((item) => item.source === 'system' && item.binding !== undefined),
  );
  if (
    used &&
    (protocol.major < floor.major ||
      (protocol.major === floor.major && protocol.minor < floor.minor))
  ) {
    fail(
      `toposPlugin.runtime.nativeCapabilities 的 binding 需要 toposPlugin.protocol 至少为 ${String(floor.major)}.${String(floor.minor)}。`,
    );
  }
}

export function parseProcessCapabilityRequests(
  value: unknown,
): readonly ProcessCapabilityRequestV1[] {
  if (value === undefined) {
    return Object.freeze([]);
  }
  const requests = Object.freeze(
    arrayOf(value, 'toposPlugin.runtime.nativeCapabilities').map(requestOf),
  );
  if (new Set(requests.map(({ requestId }) => requestId)).size !== requests.length) {
    return fail('toposPlugin.runtime.nativeCapabilities 的 requestId 不得重复。');
  }
  return requests;
}
