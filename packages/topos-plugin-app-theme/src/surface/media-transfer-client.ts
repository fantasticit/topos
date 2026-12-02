import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { fileBase64 } from './media-file.js';

/** 仅持有一次分块传输，取消在在途消息结束后清理，不与宿主写入竞争。 */
export async function transferMedia(input: {
  client: Pick<PluginSurfaceClient, 'callControl'>;
  file: File;
  signal: AbortSignal;
  posterId: string;
  progress: (bytes: number) => void;
}): Promise<void> {
  const { client, file, signal } = input;
  const bytes = await file.arrayBuffer();
  signal.throwIfAborted();
  const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  signal.throwIfAborted();
  const transfer = (await client.callControl('theme.media.transfer.begin', {
    bytes: file.size,
    sha256,
  })) as { id: string; chunkBytes: number };
  let finished = false;
  try {
    if (
      !Number.isSafeInteger(transfer.chunkBytes) ||
      transfer.chunkBytes < 1 ||
      transfer.chunkBytes > 1024 * 1024
    ) {
      throw new Error('MEDIA_CHUNK_INVALID');
    }
    for (let offset = 0, index = 0; offset < file.size; offset += transfer.chunkBytes, index++) {
      signal.throwIfAborted();
      const base64 = await fileBase64(file.slice(offset, offset + transfer.chunkBytes), signal);
      signal.throwIfAborted();
      await client.callControl('theme.media.transfer.append', { id: transfer.id, index, base64 });
      input.progress(Math.min(file.size, offset + transfer.chunkBytes));
    }
    signal.throwIfAborted();
    await client.callControl('theme.media.transfer.finish', {
      id: transfer.id,
      displayName: file.name,
      posterId: input.posterId,
    });
    finished = true;
  } finally {
    if (!finished) {
      await client
        .callControl('theme.media.transfer.cancel', { id: transfer.id })
        .catch(() => undefined);
    }
  }
}
