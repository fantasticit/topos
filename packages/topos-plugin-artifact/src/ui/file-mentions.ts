import type { UiMentionItem, UiMentionQuery, UiMountContext } from '@topos/ui-extension';
import { ARTIFACT_UI_OWNER, loadAllArtifacts } from './library-control.js';

export async function queryFiles(
  input: UiMentionQuery,
  context: UiMountContext,
): Promise<readonly UiMentionItem[]> {
  const control = context.services.control;
  if (control === undefined || input.sessionId === undefined) {
    return [];
  }
  const needle = input.query.trim().toLocaleLowerCase();
  const rows = await loadAllArtifacts(control);
  return rows
    .filter(
      (row) =>
        row.sessionId === input.sessionId &&
        (input.workspaceId === undefined ||
          row.workspaceId === undefined ||
          row.workspaceId === input.workspaceId),
    )
    .filter((row) => `${row.name} ${row.id}`.toLocaleLowerCase().includes(needle))
    .map((row) => ({ id: row.id, label: row.name }));
}

export function openFile(item: UiMentionItem, context: UiMountContext): void {
  context.services.navigation?.openRoute(`plugin:${ARTIFACT_UI_OWNER}:library`, {
    artifactId: item.id,
  });
}
