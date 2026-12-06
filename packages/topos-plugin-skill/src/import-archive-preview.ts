import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { ControlError } from '@topos/core/plugin-control';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { archiveBaseName, extractArchive } from './archive.js';
import { MAX_RESOURCE_BYTES } from './document-files.js';
import { createImportPreview } from './import-preview.js';
import { libraryAccess } from './library-storage.js';

/** 上传完成后只解包并预览；没有安装提交。源保留到预览到期校验，不能随上传会话清掉。 */
export async function previewUploadedArchive(
  context: PluginControlContext,
  archive: string,
  name: string,
) {
  const access = libraryAccess(context);
  await mkdir(path.join(access.root, 'imports'), { recursive: true });
  const staging = await mkdtemp(path.join(access.root, 'imports', '.upload-'));
  const source = path.join(staging, archiveBaseName(name));
  try {
    await extractArchive(archive, source, { maxBytes: MAX_RESOURCE_BYTES });
    return await createImportPreview(access, { source }, staging);
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    if (context.signal?.aborted) {
      throw error;
    }
    throw new ControlError(
      'SKILL_IMPORT_INVALID',
      '压缩包无法安全预览。请检查包内路径、文件大小和主正文后重新选择。',
    );
  }
}
