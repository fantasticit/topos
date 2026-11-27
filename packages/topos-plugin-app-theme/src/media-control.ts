import { MediaTransfer } from './media-transfer.js';
import { ControlError } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { createMediaLibrary, localMediaSource } from './media-store.js';
import { userThemesLocation } from './user-themes.js';
import { bundledWallpapers, readBundledWallpaper } from './bundled-media.js';
import type { MediaIndex } from './media-types.js';
import { importedBytes, readMediaResource, decodeImportedBytes } from './media-bytes.js';

export const MEDIA_CONTROL_METHODS = [
  'theme.media.transfer.begin',
  'theme.media.transfer.append',
  'theme.media.transfer.finish',
  'theme.media.transfer.cancel',
  'theme.media.read',
  'theme.media.import-bytes',
  'theme.media.list',
  'theme.media.import',
  'theme.media.select',
  'theme.media.remove',
  'theme.media.cancel',
  'theme.media.status',
  'theme.media.bundled.read',
  'theme.media.configure',
  'theme.media.reset',
] as const;
interface MediaJob {
  readonly controller: AbortController;
  phase: 'importing' | 'completed' | 'failed' | 'cancelled';
  loaded: number;
}
const owners = new WeakMap<
  object,
  Map<
    string,
    {
      library: ReturnType<typeof createMediaLibrary>;
      transfer: MediaTransfer;
      ready: Promise<void>;
      jobs: Map<string, MediaJob>;
    }
  >
>();
export function mediaOwner(context: PluginControlContext) {
  if (context.runtime === undefined || context.userId === undefined) {
    throw new Error('MEDIA_RUNTIME_UNAVAILABLE');
  }
  let users = owners.get(context.runtime);
  if (users === undefined) {
    users = new Map();
    owners.set(context.runtime, users);
  }
  let owner = users.get(context.userId);
  if (owner === undefined) {
    const dir = userThemesLocation(
      { home: context.home, layout: context.runtime.layout },
      context.userId,
    ).dir;
    const library = createMediaLibrary(dir, context.runtime.storage.createDocStore(`${dir}/media`));
    owner = {
      library,
      transfer: new MediaTransfer(`${dir}/media/transfers`),
      ready: library.recover(),
      jobs: new Map(),
    };
    users.set(context.userId, owner);
  }
  return owner;
}
function text(params: Record<string, unknown>, key: string): string {
  const value = params[key];
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) {
    throw new Error('MEDIA_PARAMETER_INVALID');
  }
  return value;
}
async function importFor(
  context: PluginControlContext,
  params: Record<string, unknown>,
  owner: ReturnType<typeof mediaOwner>,
) {
  const id = text(params, 'jobId');
  for (const [key, job] of owner.jobs) {
    if (owner.jobs.size < 100) {
      break;
    }
    if (job.phase !== 'importing') {
      owner.jobs.delete(key);
    }
  }
  if (
    owner.jobs.has(id) ||
    owner.jobs.size >= 100 ||
    [...owner.jobs.values()].some((job) => job.phase === 'importing')
  ) {
    throw new Error('MEDIA_JOB_CONFLICT');
  }
  const controller = new AbortController();
  const job: MediaJob = { controller, phase: 'importing', loaded: 0 };
  owner.jobs.set(id, job);
  const abort = () => controller.abort();
  context.signal?.addEventListener('abort', abort, { once: true });
  if (context.signal?.aborted) {
    abort();
  }
  try {
    const posterId = typeof params.posterId === 'string' ? params.posterId : undefined;
    const asset = await owner.library.import(
      params.base64 === undefined
        ? localMediaSource(text(params, 'source'), controller.signal)
        : importedBytes(params.base64),
      text(params, 'displayName'),
      {
        signal: controller.signal,
        ...(params.posterBase64 === undefined
          ? {}
          : { posterBytes: decodeImportedBytes(params.posterBase64, 6 * 1024 * 1024) }),
        ...(posterId === undefined ? {} : { posterId }),
        onProgress: (loaded) => {
          job.loaded = loaded;
        },
      },
    );
    job.phase = 'completed';
    context.clientAppearance?.changed();
    return asset;
  } catch (error) {
    job.phase = controller.signal.aborted ? 'cancelled' : 'failed';
    throw error;
  } finally {
    context.signal?.removeEventListener('abort', abort);
  }
}
export async function handleMediaControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  try {
    const owner = mediaOwner(context);
    await owner.ready;
    if (method.startsWith('theme.media.transfer.')) {
      return handleTransfer(context, method, params, owner);
    }
    const reads: Record<string, () => Promise<unknown>> = {
      'theme.media.list': async () => ({
        ...(await owner.library.read()),
        bundled: await bundledWallpapers(),
        externalSource: 'not-connected',
      }),
      'theme.media.bundled.read': () =>
        readBundledWallpaper(text(params, 'id'), params.previewOnly === true),
      'theme.media.read': () =>
        readMediaResource(owner.library, text(params, 'id'), params.previewOnly === true),
    };
    const read = reads[method];
    if (read !== undefined) {
      return await read();
    }
    if (method === 'theme.media.import' || method === 'theme.media.import-bytes') {
      if (method === 'theme.media.import-bytes' && typeof params.base64 !== 'string') {
        throw new Error('MEDIA_PARAMETER_INVALID');
      }
      return await importFor(context, params, owner);
    }
    if (method === 'theme.media.status' || method === 'theme.media.cancel') {
      return mediaJobStatus(owner, method, params);
    }
    if (method === 'theme.media.select') {
      const id = params.id === null ? null : text(params, 'id');
      const result = await owner.library.select(
        id,
        params.playback === 'dynamic' ? 'dynamic' : 'static',
      );
      context.clientAppearance?.changed();
      return result;
    }
    if (method === 'theme.media.configure' || method === 'theme.media.reset') {
      const result =
        method === 'theme.media.reset'
          ? await owner.library.reset()
          : await owner.library.configure(params.composition as MediaIndex['composition']);
      context.clientAppearance?.changed();
      return result;
    }
    if (method !== 'theme.media.remove') {
      throw new Error('MEDIA_PARAMETER_INVALID');
    }
    await owner.library.remove(text(params, 'id'));
    context.clientAppearance?.changed();
    return undefined;
  } catch (error) {
    const code =
      error instanceof Error && /^MEDIA_[A-Z_]+$/.test(error.message)
        ? error.message
        : 'MEDIA_OPERATION_FAILED';
    throw new ControlError(
      code,
      '壁纸操作未完成：所选资源不可用或操作已取消。请重新选择媒体或重试。',
    );
  }
}

function mediaJobStatus(
  owner: ReturnType<typeof mediaOwner>,
  method: string,
  params: Record<string, unknown>,
) {
  const job = owner.jobs.get(text(params, 'jobId'));
  if (job === undefined) {
    throw new Error('MEDIA_JOB_NOT_FOUND');
  }
  if (method === 'theme.media.cancel' && job.phase === 'importing') {
    job.controller.abort();
  }
  return { phase: job.phase, loadedBytes: job.loaded };
}

async function handleTransfer(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
  owner: ReturnType<typeof mediaOwner>,
) {
  if (method === 'theme.media.transfer.begin') {
    return owner.transfer.begin(params.bytes as number, text(params, 'sha256'));
  }
  if (method === 'theme.media.transfer.append') {
    return owner.transfer.append(
      text(params, 'id'),
      params.index as number,
      typeof params.base64 === 'string' ? params.base64 : '',
    );
  }
  if (method === 'theme.media.transfer.cancel') {
    return owner.transfer.cancel(text(params, 'id'));
  }
  if (method === 'theme.media.transfer.finish') {
    const result = await owner.transfer.finish(text(params, 'id'), (source) =>
      owner.library.import(source, text(params, 'displayName'), {
        ...(context.signal ? { signal: context.signal } : {}),
        ...(typeof params.posterId === 'string' ? { posterId: params.posterId } : {}),
      }),
    );
    context.clientAppearance?.changed();
    return result;
  }
  throw new Error('MEDIA_PARAMETER_INVALID');
}
