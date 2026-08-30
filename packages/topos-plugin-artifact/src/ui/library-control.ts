import type { UiControlProxy } from '@topos/ui-extension';
import type { RetrievedPayload } from './AppLibrary.js';
import { asLibrary } from './library-records.js';

export const ARTIFACT_UI_OWNER = '@topos/plugin-artifact';

export async function loadAllArtifacts(
  control: UiControlProxy,
  query?: { readonly kind?: string },
) {
  const kind = query?.kind?.trim();
  const params = kind === undefined || kind === '' ? undefined : { kind };
  const method = `${ARTIFACT_UI_OWNER}.search-all`;
  return asLibrary(
    await (params === undefined ? control.call(method) : control.call(method, params)),
  );
}

export function retrievePayloadOf(raw: unknown): RetrievedPayload | undefined {
  if (typeof raw !== 'object' || raw === null || !('mediaType' in raw) || !('bytes' in raw)) {
    return undefined;
  }
  return typeof raw.mediaType === 'string' && typeof raw.bytes === 'string'
    ? { mediaType: raw.mediaType, bytes: raw.bytes }
    : undefined;
}
