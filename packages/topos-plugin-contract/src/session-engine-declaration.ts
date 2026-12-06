/**
 * 整会话执行引擎的契约（协议 1.13 起）：清单声明、会话输入里的引擎选择、会话展示的绑定事实。
 * 平台只校验结构与清单内交叉引用，不解释引擎、模型行或 `ref` 的取值。
 */
import { arrayOf, fail, objectOf, rejectUnknown, stringOf } from './manifest-fields.js';
import { METRIC_KEY_GRAMMAR } from './metric-declaration.js';
import { SOURCE_QUOTA_MIN_PROTOCOL } from './source-quota.js';
import { recordOf } from './surface-parse-utils.js';
import type {
  PluginBrandIconDeclaration,
  PluginProtocolVersion,
  PluginSessionEngineBinding,
  PluginSessionEngineDeclaration,
  PluginSessionEngineSelection,
  SessionEnginePermission,
} from './types.js';

/** 四档权限的全部取值，升序排列（越往后放行越多）。 */
export const SESSION_ENGINE_PERMISSIONS: readonly SessionEnginePermission[] = Object.freeze([
  'read-only',
  'ask-outside',
  'native-auto',
  'full',
]);

/*
 * 带引擎选择的提交被宿主拒收时的稳定错误码。宿主只回码与插件标识，不拼给人看的话；
 * 两端按自己的插件目录解析显示名。三种拒收都不写归属事实、不调用主模型。
 */
/** 点名的拥有者不在场、没声明该引擎或没认领这一句。 */
export const SESSION_ENGINE_UNCLAIMED_CODE = 'SESSION_ENGINE_UNCLAIMED';
/**
 * 会话已归别的插件：归属不转让，这一句须在新会话里提交。没有归属的会话（含已有对话的）里
 * 选引擎按轮认领，不用这个码。
 */
export const SESSION_ENGINE_NEEDS_NEW_SESSION_CODE = 'SESSION_ENGINE_NEEDS_NEW_SESSION';
/** 所选档位不在该引擎声明的档位上限内。 */
export const SESSION_ENGINE_PERMISSION_UNAVAILABLE_CODE = 'SESSION_ENGINE_PERMISSION_UNAVAILABLE';

/** `sessionEngines` 引入的最低协议次版本：只加不改，抬次版本。 */
export const SESSION_ENGINES_MIN_PROTOCOL: PluginProtocolVersion = Object.freeze({
  major: 1,
  minor: 13,
});

const NAME = 'toposPlugin.declares.sessionEngines';
const KEYS = ['id', 'title', 'brandIcon', 'models', 'quota', 'permissionLevels'] as const;
const TITLE_LIMIT = 160;
const REF_LIMIT = 1024;
/** 思考档名（引擎行上报、选择里交回）的长度上限。 */
export const SESSION_ENGINE_THINKING_LIMIT = 64;

function isPermission(value: unknown): value is SessionEnginePermission {
  return (SESSION_ENGINE_PERMISSIONS as readonly unknown[]).includes(value);
}

function permissionLevelsOf(value: unknown, name: string): readonly SessionEnginePermission[] {
  const levels = arrayOf(value, name);
  if (levels.length === 0 || !levels.every(isPermission)) {
    return fail(`${name} 必须是非空数组，取值只能是 ${SESSION_ENGINE_PERMISSIONS.join(' / ')}。`);
  }
  if (new Set(levels).size !== levels.length) {
    return fail(`${name} 不得重复。`);
  }
  return Object.freeze([...levels]);
}

interface DeclarationScope {
  readonly controls: readonly string[];
  readonly brandIcons: readonly PluginBrandIconDeclaration[] | undefined;
}

function declarationOf(
  value: unknown,
  index: number,
  scope: DeclarationScope,
): PluginSessionEngineDeclaration {
  const name = `${NAME}[${String(index)}]`;
  const raw = objectOf(value, name);
  rejectUnknown(raw, KEYS, name);
  if (typeof raw.id !== 'string' || !METRIC_KEY_GRAMMAR.test(raw.id)) {
    return fail(`${name}.id 必须以小写字母开头、只含小写字母数字与连字符、至多 32 个字符。`);
  }
  const title = stringOf(raw.title, `${name}.title`);
  if (title.length > TITLE_LIMIT) {
    return fail(`${name}.title 不得超过 ${String(TITLE_LIMIT)} 个字符。`);
  }
  const brandIcon = stringOf(raw.brandIcon, `${name}.brandIcon`);
  if (!(scope.brandIcons ?? []).some((icon) => icon.id === brandIcon)) {
    return fail(`${name}.brandIcon 必须是本清单 brandIcons 里声明的种子。`);
  }
  const models = stringOf(raw.models, `${name}.models`);
  if (!scope.controls.includes(models)) {
    return fail(`${name}.models 必须是本清单 controls 里登记的 control。`);
  }
  const quota = raw.quota === undefined ? undefined : stringOf(raw.quota, `${name}.quota`);
  if (quota !== undefined && !scope.controls.includes(quota)) {
    return fail(`${name}.quota 必须是本清单 controls 里登记的 control。`);
  }
  return Object.freeze({
    id: raw.id,
    title,
    brandIcon,
    models,
    ...(quota === undefined ? {} : { quota }),
    permissionLevels: permissionLevelsOf(raw.permissionLevels, `${name}.permissionLevels`),
  });
}

/** 解析清单的 `sessionEngines`：`brandIcon` 与 `models` 必须命中同一清单的声明，id 不得重复。 */
export function parseSessionEngineDeclarations(
  value: unknown,
  scope: DeclarationScope,
): readonly PluginSessionEngineDeclaration[] {
  const engines = arrayOf(value, NAME).map((item, index) => declarationOf(item, index, scope));
  if (new Set(engines.map(({ id }) => id)).size !== engines.length) {
    return fail(`${NAME} 的 id 不得重复。`);
  }
  return Object.freeze(engines);
}

const below = (protocol: PluginProtocolVersion, floor: PluginProtocolVersion): boolean =>
  protocol.major < floor.major || (protocol.major === floor.major && protocol.minor < floor.minor);

/** 用了 `sessionEngines` 却声称低于 1.13、或用了 `quota` 却声称低于 1.14 的清单当场报错。 */
export function assertSessionEnginesProtocol(
  protocol: PluginProtocolVersion,
  engines: readonly PluginSessionEngineDeclaration[] | undefined,
): void {
  const floor = SESSION_ENGINES_MIN_PROTOCOL;
  if (engines !== undefined && below(protocol, floor)) {
    fail(
      `${NAME} 需要 toposPlugin.protocol 至少为 ${String(floor.major)}.${String(floor.minor)}。`,
    );
  }
  const quota = SOURCE_QUOTA_MIN_PROTOCOL;
  if (engines?.some((engine) => engine.quota !== undefined) === true && below(protocol, quota)) {
    fail(
      `${NAME}[].quota 需要 toposPlugin.protocol 至少为 ${String(quota.major)}.${String(quota.minor)}。`,
    );
  }
}

const tokenOf = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.trim() !== '' && value.length <= limit;

/** 会话输入里的引擎选择：三格齐全才收，多余字段丢弃。 */
export function sessionEngineSelectionOf(value: unknown): PluginSessionEngineSelection | undefined {
  const row = recordOf(value);
  if (
    !row ||
    !tokenOf(row.engineId, TITLE_LIMIT) ||
    !tokenOf(row.ref, REF_LIMIT) ||
    !isPermission(row.permission)
  ) {
    return undefined;
  }
  return {
    engineId: row.engineId,
    ref: row.ref,
    permission: row.permission,
    // 思考档位可选；不是短串即当没给（引擎默认），不拒整条选择。
    ...(tokenOf(row.thinking, SESSION_ENGINE_THINKING_LIMIT) ? { thinking: row.thinking } : {}),
  };
}

/** 会话展示的引擎绑定：五格齐全才收，多余字段丢弃。 */
export function sessionEngineBindingOf(value: unknown): PluginSessionEngineBinding | undefined {
  const row = recordOf(value);
  const selection = sessionEngineSelectionOf(value);
  if (!row || !selection || !tokenOf(row.owner, REF_LIMIT) || !tokenOf(row.label, TITLE_LIMIT)) {
    return undefined;
  }
  return { owner: row.owner, ...selection, label: row.label };
}
