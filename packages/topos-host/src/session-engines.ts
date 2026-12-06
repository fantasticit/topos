/**
 * **整会话执行引擎的宿主落点**（协议 1.13 的 `declares.sessionEngines`）。
 *
 * 两件事：①`session.engines.list` 遍历已启用插件声明的引擎，调它们登记的列表 control，
 * 每行由宿主补上拥有者与引擎标识；②`session.submit` 带引擎选择时，校验拥有者声明了这个
 * 引擎、档位在声明上限内，交给认领落点只问拥有者。
 *
 * 宿主不认识任何引擎，也不解释 `ref`：行是插件给的不透明数据，宿主只校验结构。
 */
import {
  SESSION_ENGINE_NEEDS_NEW_SESSION_CODE,
  SESSION_ENGINE_PERMISSION_UNAVAILABLE_CODE,
  SESSION_ENGINE_PERMISSIONS,
  SESSION_ENGINE_THINKING_LIMIT,
  SESSION_ENGINE_UNCLAIMED_CODE,
  sessionEngineSelectionOf,
  type PluginSessionEngineDeclaration,
  type SessionEnginePermission,
} from '@topos/plugin-contract';

import { enabledPluginIdsOf } from './enabled-plugin-set.js';
import { HostError, isHostError } from './errors.js';
import type { ToposHost } from './host.js';
import { optionalString } from './json-rpc.js';
import { modelError } from './model-management-values.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';
import { callPluginControl } from './plugin-call-rpc.js';
import type { SubmittedEngine } from './types.js';

const NAME_LIMIT = 160;
const REF_LIMIT = 1024;
const ROW_LIMIT = 1000;
const THINKING_LEVEL_LIMIT = 16;
const MODALITIES = ['text', 'image', 'audio', 'video'] as const;
const LIST_FAILED = 'SESSION_ENGINE_LIST_FAILED';
const LIST_INVALID = 'SESSION_ENGINE_LIST_INVALID';

export interface OwnedEngine {
  readonly owner: string;
  readonly declaration: PluginSessionEngineDeclaration;
}

/** 已启用插件声明的全部引擎，按目录顺序。 */
export async function enabledEnginesOf(host: ToposHost): Promise<readonly OwnedEngine[]> {
  const enabled = await enabledPluginIdsOf(host);
  return pluginCatalogOf(host).flatMap((entry) =>
    enabled.has(entry.manifest.id)
      ? (entry.manifest.declares.sessionEngines ?? []).map((declaration) => ({
          owner: entry.manifest.id,
          declaration,
        }))
      : [],
  );
}

function engineError(code: string, owner: string): HostError {
  // 只回码与插件标识，不拼给人看的话：两端按各自的插件目录解析显示名。
  return new HostError(code, code, {
    rpcCode: -32010,
    httpStatus: 409,
    details: { pluginId: owner },
  });
}

export const engineUnclaimed = (owner: string): HostError =>
  engineError(SESSION_ENGINE_UNCLAIMED_CODE, owner);

export const engineNeedsNewSession = (owner: string): HostError =>
  engineError(SESSION_ENGINE_NEEDS_NEW_SESSION_CODE, owner);

/**
 * `session.submit` 的引擎选择：`modelSelection = { kind: 'engine', owner, engineId, ref }`，
 * 档位走顶层 `permission`。**档位必填**——宿主对 `sandboxMode` 的缺省是最宽档，引擎选择
 * 不能借它；不在声明上限内即拒，不降级、不升级。
 */
export async function submittedEngineOf(
  host: ToposHost,
  selection: Record<string, unknown>,
  params: Record<string, unknown>,
): Promise<SubmittedEngine> {
  const owner = selection.owner;
  const picked = sessionEngineSelectionOf({
    engineId: selection.engineId,
    ref: selection.ref,
    permission: params.permission,
    // 思考档位随引擎选择走（`modelSelection.thinking`），宿主不解释档名，原样交给拥有者。
    thinking: selection.thinking,
  });
  if (typeof owner !== 'string' || owner === '' || picked === undefined) {
    return modelError('INVALID_PARAMS', '模型选择类型无效，请重新选择。');
  }
  const engine = (await enabledEnginesOf(host)).find(
    (one) => one.owner === owner && one.declaration.id === picked.engineId,
  );
  if (engine === undefined) {
    throw engineUnclaimed(owner);
  }
  if (!engine.declaration.permissionLevels.includes(picked.permission)) {
    throw engineError(SESSION_ENGINE_PERMISSION_UNAVAILABLE_CODE, owner);
  }
  return Object.freeze({ owner, selection: Object.freeze(picked) });
}

/** 同一输入标识重复提交时用来判「是不是同一个选择」。 */
export function engineIdentityOf(engine: SubmittedEngine | undefined): string | undefined {
  return engine === undefined
    ? undefined
    : JSON.stringify([engine.owner, engine.selection.engineId, engine.selection.ref]);
}

// ---- session.engines.list -------------------------------------------------------------

type JsonRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const tokenOf = (value: unknown, limit: number): string | undefined =>
  typeof value === 'string' && value.trim() !== '' && value.length <= limit ? value : undefined;

function invalid(): never {
  throw new HostError(LIST_INVALID, LIST_INVALID);
}

function capabilitiesOf(value: unknown): JsonRecord | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isRecord(value)) {
    return invalid();
  }
  const modalities = value.inputModalities;
  if (
    modalities !== undefined &&
    (!Array.isArray(modalities) ||
      !modalities.every((one) => (MODALITIES as readonly unknown[]).includes(one)))
  ) {
    return invalid();
  }
  if (value.thinking !== undefined && typeof value.thinking !== 'boolean') {
    return invalid();
  }
  const levels = thinkingLevelsOf(value.thinkingLevels);
  return Object.freeze({
    ...(modalities === undefined ? {} : { inputModalities: Object.freeze([...modalities]) }),
    ...(value.thinking === undefined ? {} : { thinking: value.thinking }),
    ...(levels === undefined ? {} : { thinkingLevels: levels }),
  });
}

/** 引擎自报的思考档名：短串、不重复、不超过上限条；宿主只校验结构，不解释档名。 */
function thinkingLevelsOf(value: unknown): readonly string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (
    !Array.isArray(value) ||
    value.length > THINKING_LEVEL_LIMIT ||
    !value.every((one) => tokenOf(one, SESSION_ENGINE_THINKING_LIMIT) !== undefined) ||
    new Set(value).size !== value.length
  ) {
    return invalid();
  }
  return Object.freeze([...(value as readonly string[])]);
}

/** 行上报的档位只能在声明上限之内收窄；没报即取上限。顺序按四档升序。 */
function permissionLevelsOf(
  value: unknown,
  ceiling: readonly SessionEnginePermission[],
): readonly SessionEnginePermission[] {
  if (value !== undefined && !Array.isArray(value)) {
    return invalid();
  }
  const reported = value ?? ceiling;
  return Object.freeze(
    SESSION_ENGINE_PERMISSIONS.filter(
      (level) => ceiling.includes(level) && (reported as readonly unknown[]).includes(level),
    ),
  );
}

/**
 * 行上的新任务默认档（可选）：必须是四档之一，否则整行不合规；不在这一行收窄后的档位里即不转交
 * （贡献方的设置可能早于档位收窄）。
 */
function defaultPermissionOf(
  value: unknown,
  levels: readonly SessionEnginePermission[],
): SessionEnginePermission | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!(SESSION_ENGINE_PERMISSIONS as readonly unknown[]).includes(value)) {
    return invalid();
  }
  return levels.find((level) => level === value);
}

function rowOf(raw: unknown, engine: OwnedEngine): JsonRecord {
  if (!isRecord(raw)) {
    return invalid();
  }
  const permissionLevels = permissionLevelsOf(
    raw.permissionLevels,
    engine.declaration.permissionLevels,
  );
  const defaultPermission = defaultPermissionOf(raw.defaultPermission, permissionLevels);
  const ref = tokenOf(raw.ref, REF_LIMIT);
  const displayName = tokenOf(raw.displayName, NAME_LIMIT);
  const sourceId = tokenOf(raw.sourceId, NAME_LIMIT);
  const sourceTitle = tokenOf(raw.sourceTitle, NAME_LIMIT);
  const sourceKind = raw.sourceKind === undefined ? undefined : tokenOf(raw.sourceKind, NAME_LIMIT);
  if (
    ref === undefined ||
    displayName === undefined ||
    sourceId === undefined ||
    sourceTitle === undefined ||
    (raw.sourceKind !== undefined && sourceKind === undefined) ||
    typeof raw.ready !== 'boolean'
  ) {
    return invalid();
  }
  const capabilities = capabilitiesOf(raw.capabilities);
  // 拥有者与引擎标识由宿主补，插件自报的一律不采信。
  return Object.freeze({
    owner: engine.owner,
    engineId: engine.declaration.id,
    engineTitle: engine.declaration.title,
    brandIcon: engine.declaration.brandIcon,
    ref,
    displayName,
    sourceId,
    sourceTitle,
    ...(sourceKind === undefined ? {} : { sourceKind }),
    ...(capabilities === undefined ? {} : { capabilities }),
    ready: raw.ready,
    permissionLevels,
    ...(defaultPermission === undefined ? {} : { defaultPermission }),
  });
}

function rowsOf(value: unknown, engine: OwnedEngine): readonly JsonRecord[] {
  const list = isRecord(value) ? value.models : value;
  if (!Array.isArray(list) || list.length > ROW_LIMIT) {
    return invalid();
  }
  const rows = list.map((raw) => rowOf(raw, engine));
  if (new Set(rows.map((row) => row.ref)).size !== rows.length) {
    return invalid();
  }
  return rows;
}

interface ListingFailure {
  readonly owner: string;
  readonly engineId: string;
  readonly code: string;
}

type Listing = { readonly rows: readonly JsonRecord[] } | { readonly failure: ListingFailure };

async function listingOf(host: ToposHost, engine: OwnedEngine, workspaceId: string | undefined) {
  try {
    const value = await callPluginControl(host, {
      pluginId: engine.owner,
      method: engine.declaration.models,
      params: {
        ...(workspaceId === undefined ? {} : { workspaceId }),
        engineId: engine.declaration.id,
      },
    });
    return { rows: rowsOf(value, engine) } satisfies Listing;
  } catch (error) {
    const code = isHostError(error) ? error.code : LIST_FAILED;
    return {
      failure: { owner: engine.owner, engineId: engine.declaration.id, code },
    } satisfies Listing;
  }
}

/**
 * `session.engines.list`：`{ models, failures }`。一家列表失败只让它自己的行缺席并带回稳定
 * 错误码，不影响别家与主模型列表；没有任何插件声明引擎时两格都为空。
 */
export async function listSessionEngines(
  host: ToposHost,
  params: Record<string, unknown>,
): Promise<{
  readonly models: readonly JsonRecord[];
  readonly failures: readonly ListingFailure[];
}> {
  const workspaceId =
    optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? undefined;
  const listings: readonly Listing[] = await Promise.all(
    (await enabledEnginesOf(host)).map((engine) => listingOf(host, engine, workspaceId)),
  );
  return {
    models: listings.flatMap((one) => ('rows' in one ? one.rows : [])),
    failures: listings.flatMap((one) => ('failure' in one ? [one.failure] : [])),
  };
}
