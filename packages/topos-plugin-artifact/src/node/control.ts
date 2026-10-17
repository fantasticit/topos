import path from 'node:path';

import { ControlError, requiredString } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { DEFAULT_OUTPUT_DIRNAME } from '../artifact/index.js';
import {
  artifactQueryOf,
  deliveredPathOf,
  explainArtifact,
  libraryForControl,
  requiredId,
  requireWorkspace,
  retrieveArtifact,
  searchAllLibraries,
  searchLibrary,
  workspaceIdOf,
} from './library-query.js';
import {
  ARTIFACT_FILE_CONTROL_METHODS,
  handleArtifactFileControl,
  isArtifactFileControlMethod,
} from './library-files.js';
import {
  explainFileSource,
  FILE_SOURCE_EXPLAIN_METHOD,
  FILE_SOURCE_LIST_METHOD,
  listFileSource,
} from './library-file-source.js';
import { revealArtifact } from './library-reveal.js';
import { thumbnailArtifact } from './library-thumbnail.js';
import { COLLAB_CONTROL_METHODS, handleArtifactCollabControl } from './collab-control.js';

export const ARTIFACT_CONTROL_METHODS = [
  'library.search',
  'library.search-all',
  'library.explain',
  'library.retrieve',
  'library.thumbnail',
  'library.attach',
  'library.reveal',
  'library.delete',
  FILE_SOURCE_LIST_METHOD,
  FILE_SOURCE_EXPLAIN_METHOD,
  ...ARTIFACT_FILE_CONTROL_METHODS,
  ...COLLAB_CONTROL_METHODS,
] as const;

async function attachArtifact(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<{ readonly path: string }> {
  const sourceId = workspaceIdOf(context, params);
  const library = libraryForControl(context, sourceId);
  const id = requiredId(params);
  const payload = await retrieveArtifact(context, library, id, false);
  const lookup = await library.get(id);
  if (lookup.kind === 'missing') {
    throw new ControlError('LIBRARY_MISSING', '文件已不可用，请刷新文件列表后重试。');
  }
  const save = requireWorkspace(context).saveFile;
  if (save === undefined) {
    throw new ControlError(
      'ARTIFACT_SAVE_UNAVAILABLE',
      '当前宿主未提供文件保存能力，无法把这件产物添加到目标工作区。',
    );
  }
  const saved = await save(
    requiredString(params, 'targetWorkspaceId'),
    lookup.entry.artifact.name,
    payload.bytes,
  );
  return { path: saved.path };
}

async function deleteArtifact(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<{ readonly deleted: true }> {
  const workspaceId = workspaceIdOf(context, params);
  const library = libraryForControl(context, workspaceId);
  const lookup = await library.get(requiredId(params));
  if (lookup.kind === 'missing') {
    throw new ControlError('LIBRARY_MISSING', '资料记录不存在，无法删除。请刷新资料库后重试。');
  }
  if (lookup.entry.artifact.origin.sourcePath !== undefined) {
    throw new ControlError(
      'DELETE_EXTERNAL_FILE',
      '文件保留在外部执行目录，请通过打开位置管理源文件。',
    );
  }
  const workspace = requireWorkspace(context);
  const root = await workspace.rootOf(workspaceId);
  const target = deliveredPathOf(root, lookup.entry.artifact);
  if (target === undefined) {
    throw new ControlError(
      'DELETE_NO_FILE',
      '这份资料没有可定位的工作区文件。请在文件管理器中检查。',
    );
  }
  const directory = path.join(root, DEFAULT_OUTPUT_DIRNAME);
  await workspace.deleteFile(
    workspaceId,
    DEFAULT_OUTPUT_DIRNAME,
    path.relative(directory, target).split(path.sep).join('/'),
    params.confirmed,
  );
  return { deleted: true };
}

async function retrieveForControl(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<Readonly<Record<string, unknown>>> {
  const workspaceId = workspaceIdOf(context, params);
  const payload = await retrieveArtifact(
    context,
    libraryForControl(context, workspaceId),
    requiredId(params),
  );
  if (Object.keys(payload).some((key) => /url/iu.test(key))) {
    throw new ControlError('CONTRACT', '取回契约不得含 URL 字段。');
  }
  const mediaType = payload.mediaType.split(';', 1)[0]?.trim().toLowerCase();
  const html = mediaType === 'text/html' || /\.html?$/iu.test(payload.name);
  return html && context.htmlPreview !== undefined
    ? {
        ...payload,
        htmlPreviewToken: context.htmlPreview.grant(
          Buffer.from(payload.bytes, 'base64').toString('utf8'),
        ),
      }
    : payload;
}

export async function handleArtifactControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (COLLAB_CONTROL_METHODS.includes(method)) {
    return handleArtifactCollabControl(context, method, params);
  }
  if (method === 'library.search-all') {
    return searchAllLibraries(context, artifactQueryOf(params));
  }
  if (method === FILE_SOURCE_LIST_METHOD) {
    return listFileSource(context, params);
  }
  if (isArtifactFileControlMethod(method)) {
    return handleArtifactFileControl(context, method, params);
  }
  const workspaceId = workspaceIdOf(context, params);
  if (method === 'library.search') {
    return searchLibrary(context, workspaceId);
  }
  if (method === 'library.attach') {
    return attachArtifact(context, params);
  }
  if (method === 'library.delete') {
    return deleteArtifact(context, params);
  }
  const library = libraryForControl(context, workspaceId);
  const id = requiredId(params);
  if (method === FILE_SOURCE_EXPLAIN_METHOD) {
    return explainFileSource(library, id);
  }
  if (method === 'library.explain') {
    return explainArtifact(library, id);
  }
  if (method === 'library.retrieve') {
    return retrieveForControl(context, params);
  }
  if (method === 'library.thumbnail') {
    return thumbnailArtifact(context, library, id);
  }
  if (method === 'library.reveal') {
    return revealArtifact(context, library, workspaceId, id);
  }
  throw new ControlError('ARTIFACT_CONTROL_UNKNOWN', '未知的资料库操作。', {
    rpcCode: -32601,
  });
}

export const artifactControl = controlContribution(ARTIFACT_CONTROL_METHODS, handleArtifactControl);
