/** 输入框「附加目录」（E8）读写本插件 control 的那一层：参数拼装与答复解析。 */
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

export interface ExtraDirRow {
  readonly path: string;
  /** 此刻存在且可访问；否则本轮跳过（界面标 T103）。 */
  readonly available: boolean;
}

/** 读写哪一份清单：有会话就是这条会话的，没有就是该工作区新任务的草稿。 */
export interface ExtraDirsTarget {
  readonly workspaceId: string;
  readonly sessionId?: string | undefined;
}

export type ExtraDirsAction = 'list' | 'add' | 'remove';

export function extraDirsOf(value: unknown): ExtraDirRow[] {
  const dirs = (value as { dirs?: unknown } | null)?.dirs;
  if (!Array.isArray(dirs)) {
    return [];
  }
  return dirs.flatMap((one: unknown) => {
    const row = one as { path?: unknown; available?: unknown } | null;
    return typeof row?.path === 'string'
      ? [{ path: row.path, available: row.available === true }]
      : [];
  });
}

export async function callExtraDirs(
  client: Pick<PluginSurfaceClient, 'callControl'>,
  action: ExtraDirsAction,
  target: ExtraDirsTarget,
  path?: string,
): Promise<ExtraDirRow[]> {
  const value = await client.callControl(`local-engines.extra-dirs.${action}`, {
    workspaceId: target.workspaceId,
    ...(target.sessionId === undefined ? {} : { sessionId: target.sessionId }),
    ...(path === undefined ? {} : { path }),
  });
  return extraDirsOf(value);
}
