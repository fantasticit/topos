import { readSessionAssetSelection, type SummonRef, type WorkspaceContext } from '@topos/core';

/** 已发行旧文档只由团队插件解释。空文档不回退进程环境，避免清空后自动复活。 */
export function resolveLegacyTeamSelection(
  raw: unknown,
  environment: Readonly<Record<string, string | undefined>>,
): SummonRef | undefined {
  let value: unknown;
  if (raw === null) {
    value = environment.TOPOS_TEAM;
  } else if (typeof raw === 'object' && 'team' in raw) {
    value = raw.team;
  }
  const id = typeof value === 'string' ? value.trim() : '';
  return id === '' ? undefined : { kind: 'team', id };
}

export async function teamSelectionOf(
  workspace: WorkspaceContext,
  sessionId: string,
  environment: Readonly<Record<string, string | undefined>>,
): Promise<SummonRef | undefined> {
  const state = await readSessionAssetSelection(workspace, sessionId);
  if (state.state === 'selected') {
    return state.selection.kind === 'team' ? state.selection : undefined;
  }
  if (state.state === 'none') {
    return undefined;
  }
  return resolveLegacyTeamSelection(state.raw, environment);
}
