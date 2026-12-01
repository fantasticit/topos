/**
 * `session.engines.quota`：来源额度快照（插件清单协议 1.14 的 `sessionEngines[].quota`）。
 *
 * 拉取式：界面在模型菜单打开、底部摘要出现、回合结算后各问一次，宿主不定时轮询；读取的节流
 * 与缓存归提供方。宿主只遍历已启用插件里声明了额度 control 的引擎，闭合解析答复，并盖上拥有者
 * 与引擎标识——插件只能为自己的来源说话，自报的拥有者一律不采信。宿主不认识任何来源。
 */
import { sourceQuotaSnapshotOf, type PluginSourceQuotaSnapshot } from '@topos/plugin-contract';

import { isHostError } from './errors.js';
import type { ToposHost } from './host.js';
import { optionalString } from './json-rpc.js';
import { callPluginControl } from './plugin-call-rpc.js';
import { enabledEnginesOf, type OwnedEngine } from './session-engines.js';

const QUOTA_LIMIT = 100;
const QUOTA_FAILED = 'SESSION_ENGINE_QUOTA_FAILED';
const QUOTA_INVALID = 'SESSION_ENGINE_QUOTA_INVALID';

export interface OwnedSourceQuota extends PluginSourceQuotaSnapshot {
  readonly owner: string;
  readonly engineId: string;
}

interface QuotaFailure {
  readonly owner: string;
  readonly engineId: string;
  readonly code: string;
}

type Reading = { readonly quotas: readonly OwnedSourceQuota[] } | { readonly failure: string };

/** 答复必须是 `{ quotas: [...] }`；单条缺来源标识即丢，同一来源只留第一条。 */
function quotasOf(value: unknown, engine: OwnedEngine): readonly OwnedSourceQuota[] | undefined {
  const list =
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as { readonly quotas?: unknown }).quotas
      : undefined;
  if (!Array.isArray(list) || list.length > QUOTA_LIMIT) {
    return undefined;
  }
  const seen = new Set<string>();
  return list.flatMap((raw) => {
    const snapshot = sourceQuotaSnapshotOf(raw);
    if (snapshot === undefined || seen.has(snapshot.sourceId)) {
      return [];
    }
    seen.add(snapshot.sourceId);
    return [Object.freeze({ owner: engine.owner, engineId: engine.declaration.id, ...snapshot })];
  });
}

async function readingOf(
  host: ToposHost,
  engine: OwnedEngine,
  method: string,
  workspaceId: string | undefined,
): Promise<Reading> {
  try {
    const value = await callPluginControl(host, {
      pluginId: engine.owner,
      method,
      params: {
        ...(workspaceId === undefined ? {} : { workspaceId }),
        engineId: engine.declaration.id,
      },
    });
    const quotas = quotasOf(value, engine);
    return quotas === undefined ? { failure: QUOTA_INVALID } : { quotas };
  } catch (error) {
    return { failure: isHostError(error) ? error.code : QUOTA_FAILED };
  }
}

/**
 * `{ quotas, failures }`。一家失败只让它自己的快照缺席并带回稳定错误码（界面据此把它的旧值
 * 标为未更新）；没有任何插件声明额度时两格皆空。
 */
export async function readSessionEngineQuotas(
  host: ToposHost,
  params: Record<string, unknown>,
): Promise<{
  readonly quotas: readonly OwnedSourceQuota[];
  readonly failures: readonly QuotaFailure[];
}> {
  const workspaceId =
    optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? undefined;
  const engines = (await enabledEnginesOf(host)).flatMap((engine) =>
    engine.declaration.quota === undefined ? [] : [{ engine, method: engine.declaration.quota }],
  );
  const readings = await Promise.all(
    engines.map(async ({ engine, method }) => ({
      engine,
      reading: await readingOf(host, engine, method, workspaceId),
    })),
  );
  return {
    quotas: readings.flatMap(({ reading }) => ('quotas' in reading ? reading.quotas : [])),
    failures: readings.flatMap(({ engine, reading }) =>
      'failure' in reading
        ? [{ owner: engine.owner, engineId: engine.declaration.id, code: reading.failure }]
        : [],
    ),
  };
}
