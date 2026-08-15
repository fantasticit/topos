import { explainLookup, type ArtifactLibrary, type ArtifactQuery } from '@topos/core';

import { HostError } from './errors.js';

export async function searchLibrary(library: ArtifactLibrary, query?: ArtifactQuery) {
  const entries = await library.search(query);
  return entries.map((entry) => ({
    id: entry.artifact.id,
    name: entry.artifact.name,
    kind: entry.artifact.kind,
    status: entry.status,
    bytes: entry.artifact.bytes,
    createdAt: entry.artifact.createdAt,
    mediaType: entry.artifact.mediaType,
    sessionId: entry.artifact.origin.sessionId,
  }));
}

export async function explainArtifact(library: ArtifactLibrary, id: string) {
  const lookup = await library.get(id);
  return { lookup, explanation: explainLookup(lookup) };
}

export async function retrieveArtifact(library: ArtifactLibrary, id: string) {
  const lookup = await library.get(id);
  if (lookup.kind === 'missing') {
    throw new HostError('LIBRARY_MISSING', '产物标识从未出现。', { rpcCode: -32004 });
  }
  if (lookup.kind === 'cleaned') {
    throw new HostError('LIBRARY_CLEANED', '产物已清理，内容不可取回。', { rpcCode: -32005 });
  }
  const bytes = await library.fetch(id);
  return {
    bytes: Buffer.from(bytes).toString('base64'),
    mediaType: lookup.entry.artifact.mediaType,
  };
}

export function retrieveHasUrlField(payload: Readonly<Record<string, unknown>>): boolean {
  return Object.keys(payload).some((key) => /url/i.test(key));
}
