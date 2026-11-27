import type { PluginControlContext } from '@topos/plugin-node-api';
import { ControlError } from '@topos/core/plugin-control';
import { createCopy, copyStatus, listCopyStatuses } from './copy-control.js';
import { readDocument, listDocuments, writeDocument } from './document-control.js';
import {
  createImportPreview,
  discardPreview,
  listCatalog,
  registerCatalog,
} from './import-preview.js';
import { libraryAccess } from './library-storage.js';
import { handleReaderState } from './reader-state.js';
import { handleReference, resolveReference } from './reference-control.js';
import { listLocalSkills } from './local-catalog.js';

export const SKILL_LIBRARY_METHODS = [
  'skill.catalog.list',
  'skill.local.list',
  'skill.import.preview',
  'skill.catalog.import',
  'skill.import.discard',
  'skill.copy.create',
  'skill.operation.status',
  'skill.operation.list',
  'skill.document.list',
  'skill.document.read',
  'skill.document.write',
  'skill.reader.get',
  'skill.reader.put',
  'skill.reader.discard',
  'skill.reference.targets',
  'skill.reference.read',
  'skill.reference.add',
  'skill.reference.remove',
  'skill.reference.resolve',
] as const;

async function dispatch(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const access = libraryAccess(context);
  if (method === 'skill.catalog.list') {
    return listCatalog(access, params);
  }
  if (method === 'skill.local.list') {
    return listLocalSkills(access, params);
  }
  if (method === 'skill.import.preview') {
    return createImportPreview(access, params);
  }
  if (method === 'skill.import.discard') {
    return discardPreview(access, params);
  }
  if (method === 'skill.catalog.import') {
    return registerCatalog(access, params);
  }
  if (method === 'skill.copy.create') {
    return createCopy(access, params);
  }
  if (method === 'skill.operation.status') {
    return copyStatus(access, params);
  }
  if (method === 'skill.operation.list') {
    return listCopyStatuses(access, params);
  }
  if (method === 'skill.document.read') {
    return readDocument(access, params);
  }
  if (method === 'skill.document.list') {
    return listDocuments(access, params);
  }
  if (method === 'skill.document.write') {
    return writeDocument(access, params);
  }
  if (method.startsWith('skill.reader.')) {
    return handleReaderState(access, method, params);
  }
  if (method === 'skill.reference.resolve') {
    return resolveReference(access, params);
  }
  return handleReference(access, method, params);
}

export async function handleSkillLibrary(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  try {
    return await dispatch(context, method, params);
  } catch (error) {
    if (error instanceof ControlError || context.signal?.aborted) {
      throw error;
    }
    throw new ControlError(
      'SKILL_FILE_UNAVAILABLE',
      '技能数据暂时无法读取或保存。文件可能已变更或存储不可写，请保留草稿并刷新后重试。',
    );
  }
}
