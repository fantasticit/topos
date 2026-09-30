import {
  PluginManifestError,
  type PluginCapabilityDeclaration,
  type PluginContributionDeclarations,
  type PluginDependencyDeclaration,
  type PluginProtocolVersion,
  type ToposPluginManifest,
} from './types.js';

const DECLARATION_KEYS = [
  'protocol',
  'runtime',
  'capability',
  'declares',
  'annotations',
  'extensions',
] as const;
const CAPABILITY_KEYS = [
  'title',
  'description',
  'icon',
  'defaultEnabled',
  'dependencies',
  'modelSlots',
] as const;
const CONTRIBUTION_KEYS = [
  'tools',
  'prompts',
  'controls',
  'surfaces',
  'appActions',
  'events',
  'interceptors',
  'backgroundServices',
  'providedSlots',
  'consumedSlots',
] as const;

function fail(message: string, cause?: unknown): never {
  throw new PluginManifestError(
    message,
    cause === undefined ? undefined : { cause },
  );
}

function objectOf(value: unknown, name: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail(`${name} 必须是对象。`);
  }
  return value as Record<string, unknown>;
}

function rejectUnknown(
  value: Record<string, unknown>,
  allowed: readonly string[],
  name: string,
): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {fail(`${name} 含未知字段：${unknown.join('、')}。`);}
}

function stringOf(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') {return fail(`${name} 必须是非空字符串。`);}
  return value;
}

function arrayOf(value: unknown, name: string): readonly unknown[] {
  if (!Array.isArray(value)) {return fail(`${name} 必须是数组。`);}
  return Object.freeze([...value]);
}

function stringArrayOf(value: unknown, name: string): readonly string[] {
  const items = arrayOf(value, name);
  if (items.some((item) => typeof item !== 'string' || item.trim() === '')) {
    return fail(`${name} 必须是非空字符串数组。`);
  }
  return items as readonly string[];
}

function dependencyOf(value: unknown, index: number): PluginDependencyDeclaration {
  const name = `toposPlugin.capability.dependencies[${index}]`;
  const raw = objectOf(value, name);
  rejectUnknown(raw, ['id', 'range', 'required'], name);
  if (typeof raw.required !== 'boolean') {
    return fail(`${name}.required 必须是布尔值。`);
  }
  return Object.freeze({
    id: stringOf(raw.id, `${name}.id`),
    range: stringOf(raw.range, `${name}.range`),
    required: raw.required,
  });
}

function dependenciesOf(value: unknown): readonly PluginDependencyDeclaration[] {
  return Object.freeze(
    arrayOf(value, 'toposPlugin.capability.dependencies').map(dependencyOf),
  );
}

function protocolOf(value: unknown): PluginProtocolVersion {
  const text = stringOf(value, 'toposPlugin.protocol');
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.exec(text);
  if (match === null) {return fail('toposPlugin.protocol 必须是 major.minor。');}
  return Object.freeze({ major: Number(match[1]), minor: Number(match[2]) });
}

function packagePathOf(value: unknown, name: string): string {
  const path = stringOf(value, name);
  const segments = path.split('/');
  if (
    path.startsWith('/') ||
    path.includes('\\') ||
    path.includes('\0') ||
    /^[A-Za-z]:/u.test(path) ||
    segments.some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    return fail(`${name} 必须位于插件包根内。`);
  }
  return path;
}

function capabilityOf(value: unknown): PluginCapabilityDeclaration {
  const raw = objectOf(value, 'toposPlugin.capability');
  rejectUnknown(raw, CAPABILITY_KEYS, 'toposPlugin.capability');
  if (typeof raw.defaultEnabled !== 'boolean') {
    return fail('toposPlugin.capability.defaultEnabled 必须是布尔值。');
  }
  const capability: PluginCapabilityDeclaration = {
    title: stringOf(raw.title, 'toposPlugin.capability.title'),
    description: stringOf(raw.description, 'toposPlugin.capability.description'),
    defaultEnabled: raw.defaultEnabled,
    dependencies: dependenciesOf(raw.dependencies),
    modelSlots: arrayOf(raw.modelSlots, 'toposPlugin.capability.modelSlots'),
    ...(raw.icon === undefined ? {} : { icon: objectOf(raw.icon, 'toposPlugin.capability.icon') }),
  };
  return Object.freeze(capability);
}

function contributionsOf(value: unknown): PluginContributionDeclarations {
  const raw = objectOf(value, 'toposPlugin.declares');
  rejectUnknown(raw, CONTRIBUTION_KEYS, 'toposPlugin.declares');
  return Object.freeze({
    tools: arrayOf(raw.tools, 'toposPlugin.declares.tools'),
    prompts: arrayOf(raw.prompts, 'toposPlugin.declares.prompts'),
    controls: stringArrayOf(raw.controls, 'toposPlugin.declares.controls'),
    surfaces: arrayOf(raw.surfaces, 'toposPlugin.declares.surfaces'),
    appActions: arrayOf(raw.appActions, 'toposPlugin.declares.appActions'),
    events: arrayOf(raw.events, 'toposPlugin.declares.events'),
    interceptors: arrayOf(raw.interceptors, 'toposPlugin.declares.interceptors'),
    backgroundServices: arrayOf(
      raw.backgroundServices,
      'toposPlugin.declares.backgroundServices',
    ),
    providedSlots: arrayOf(raw.providedSlots, 'toposPlugin.declares.providedSlots'),
    consumedSlots: arrayOf(raw.consumedSlots, 'toposPlugin.declares.consumedSlots'),
  });
}

function openObject(value: unknown, name: string): Readonly<Record<string, unknown>> | undefined {
  return value === undefined ? undefined : Object.freeze({ ...objectOf(value, name) });
}

/** 解析 package.json 文本；解析阶段不读取文件，也不执行任何插件入口。 */
export function parseToposPluginManifest(text: string): ToposPluginManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return fail('插件包描述不是合法 JSON。', error);
  }
  const pkg = objectOf(parsed, '插件包描述');
  if ('toposKernel' in pkg) {return fail('旧字段 toposKernel 已不再接受，请迁移到 toposPlugin。');}
  const raw = objectOf(pkg.toposPlugin, 'toposPlugin');
  rejectUnknown(raw, DECLARATION_KEYS, 'toposPlugin');
  const runtime = objectOf(raw.runtime, 'toposPlugin.runtime');
  rejectUnknown(runtime, ['entry'], 'toposPlugin.runtime');
  const annotations = openObject(raw.annotations, 'toposPlugin.annotations');
  const extensions = openObject(raw.extensions, 'toposPlugin.extensions');
  if (extensions !== undefined) {rejectUnknown(extensions, ['metadata'], 'toposPlugin.extensions');}
  const metadata = openObject(extensions?.metadata, 'toposPlugin.extensions.metadata');
  return Object.freeze({
    id: stringOf(pkg.name, 'name'),
    version: stringOf(pkg.version, 'version'),
    protocol: protocolOf(raw.protocol),
    runtime: Object.freeze({ entry: packagePathOf(runtime.entry, 'toposPlugin.runtime.entry') }),
    capability: capabilityOf(raw.capability),
    declares: contributionsOf(raw.declares),
    ...(annotations === undefined ? {} : { annotations }),
    ...(extensions === undefined
      ? {}
      : { extensions: Object.freeze(metadata === undefined ? {} : { metadata }) }),
  });
}
