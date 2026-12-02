import { HUB_METHODS, handleHubControl } from './hub-control.js';
import { handleProposal, PROPOSAL_METHODS } from './proposal-control.js';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { ControlError, requiredString } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { ARCHIVE_SUFFIXES, isArchiveFile } from './archive-name.js';
import { ARCHIVE_UPLOAD_METHODS, handleArchiveUpload, uploadNameOf } from './archive-upload.js';
import { installSkills } from './install.js';
import { handleSkillManagement, SKILL_MANAGEMENT_METHODS } from './management-control.js';
import { userSkillsDirOf } from './user-skills.js';
import { handleSkillLibrary, SKILL_LIBRARY_METHODS } from './library-control.js';

export const SKILL_CONTROL_METHODS = [
  ...HUB_METHODS,
  ...PROPOSAL_METHODS,
  'skill.install-archive',
  'skill.install-dir',
  ...ARCHIVE_UPLOAD_METHODS,
  ...SKILL_MANAGEMENT_METHODS,
  ...SKILL_LIBRARY_METHODS,
] as const;

const STAGING_PREFIX = 'topos-skill-upload-';

function optionalString(params: Record<string, unknown>, field: string): string | undefined {
  const value = params[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ControlError('INVALID_PARAMS', `${field} 必须是非空字符串。`, { rpcCode: -32602 });
  }
  return value;
}

async function install(
  context: PluginControlContext,
  source: string,
  params: Record<string, unknown>,
): Promise<{ readonly installed: readonly string[] }> {
  const as = optionalString(params, 'as');
  const installed = await installSkills({
    source,
    force: params.force === true,
    skillsDir: userSkillsDirOf(
      { home: context.home, layout: context.runtime?.layout },
      context.userId,
    ),
    ...(as === undefined ? {} : { as }),
  });
  return { installed };
}

async function installArchive(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<{ readonly installed: readonly string[] }> {
  const safe = uploadNameOf(requiredString(params, 'name'));
  if (safe === undefined) {
    throw new ControlError(
      'INVALID_PARAMS',
      '该文件名无法在本机保存，安装未开始。请重命名后重新选择。',
      { rpcCode: -32602 },
    );
  }
  if (!isArchiveFile(safe)) {
    throw new ControlError(
      'INVALID_PARAMS',
      `${safe} 不是受支持的压缩包格式：仅支持 ${ARCHIVE_SUFFIXES.join(' / ')}。` +
        '若它本身就是一个技能目录，请改用「选择目录」。',
      { rpcCode: -32602 },
    );
  }
  const staging = await mkdtemp(path.join(tmpdir(), STAGING_PREFIX));
  try {
    const file = path.join(staging, safe);
    await writeFile(file, Buffer.from(requiredString(params, 'bytes'), 'base64'));
    return await install(context, file, params);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function installDirectory(
  context: PluginControlContext,
  params: Record<string, unknown>,
): Promise<{ readonly installed: readonly string[] }> {
  const source = requiredString(params, 'source');
  const isDirectory =
    path.isAbsolute(source) && (await stat(source).catch(() => null))?.isDirectory();
  if (!isDirectory) {
    throw new ControlError('INVALID_PARAMS', '请选择本机已有的技能文件夹，然后重新安装。', {
      rpcCode: -32602,
    });
  }
  return install(context, source, params);
}

export async function handleSkillControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (HUB_METHODS.includes(method as (typeof HUB_METHODS)[number])) {
    return handleHubControl(context, method, params);
  }
  if (PROPOSAL_METHODS.includes(method as (typeof PROPOSAL_METHODS)[number])) {
    return handleProposal(context, method, params);
  }
  if (SKILL_LIBRARY_METHODS.includes(method as (typeof SKILL_LIBRARY_METHODS)[number])) {
    return handleSkillLibrary(context, method, params);
  }
  if (method === 'skill.install-archive') {
    return installArchive(context, params);
  }
  if (method === 'skill.install-dir') {
    return installDirectory(context, params);
  }
  if (ARCHIVE_UPLOAD_METHODS.includes(method as (typeof ARCHIVE_UPLOAD_METHODS)[number])) {
    return handleArchiveUpload(context, method, params);
  }
  if (SKILL_MANAGEMENT_METHODS.includes(method as (typeof SKILL_MANAGEMENT_METHODS)[number])) {
    return handleSkillManagement(context, method, params);
  }
  throw new ControlError('UNKNOWN_METHOD', `未知方法 ${method}`, { rpcCode: -32601 });
}

export const skillControl = controlContribution(SKILL_CONTROL_METHODS, handleSkillControl);
