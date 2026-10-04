import type { PluginControlContext } from '@topos/plugin-node-api';

import { sniffImageMediaType } from '../artifact/sniff.js';
import type { ArtifactLibrary } from '../library/library.js';
import { lookupAvailableArtifact } from './library-query.js';

export type ArtifactThumbnail =
  | { readonly state: 'ready'; readonly mediaType: string; readonly bytes: string }
  | { readonly state: 'unavailable' }
  | { readonly state: 'none' };

export async function thumbnailArtifact(
  context: PluginControlContext,
  library: ArtifactLibrary,
  id: string,
): Promise<ArtifactThumbnail> {
  const lookup = await lookupAvailableArtifact(library, id);
  const preview = context.runtime?.preview;
  const blobs = context.runtime?.blobs;
  if (preview === undefined || blobs === undefined) {
    return { state: 'none' };
  }
  const outcome = await preview.preview(lookup.entry.artifact);
  const locator = outcome.preview?.thumbnail;
  if (locator === undefined) {
    return outcome.degraded === 'no-provider' ? { state: 'none' } : { state: 'unavailable' };
  }
  try {
    const bytes = await blobs.get(locator);
    const mediaType = sniffImageMediaType(bytes, lookup.entry.artifact.name);
    return mediaType === undefined
      ? { state: 'unavailable' }
      : { state: 'ready', mediaType, bytes: Buffer.from(bytes).toString('base64') };
  } catch {
    return { state: 'unavailable' };
  }
}
