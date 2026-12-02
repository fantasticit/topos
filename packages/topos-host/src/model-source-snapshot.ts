import type { DocStore, RunModelEvent } from '@topos/core';
import { readModelDoc } from './model-doc.js';

/** 仅从实际所选来源生成快照；没有该来源时不猜测历史名称。 */
export async function modelSourceFor(
  docs: DocStore,
  channelId: string,
): Promise<RunModelEvent['source']> {
  const channel = (await readModelDoc(docs)).channels.find((entry) => entry.id === channelId);
  return channel === undefined
    ? undefined
    : { sourceKey: channel.id, sourceTitle: channel.displayName };
}

export async function modelRecordConfigFor(
  docs: DocStore,
  profile: { readonly id: string; readonly channelId: string; readonly remoteModelId: string },
  acceptedSource?: RunModelEvent['source'],
) {
  const modelSource = acceptedSource ?? (await modelSourceFor(docs, profile.channelId));
  return {
    modelName: profile.remoteModelId,
    modelProfileId: profile.id,
    ...(modelSource === undefined ? {} : { modelSource }),
  };
}
