import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { ControlError, requiredString } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';

import { ARCHIVE_SUFFIXES, isArchiveFile } from './archive-name.js';
import { installSkills } from './install.js';
import { handleSkillManagement, SKILL_MANAGEMENT_METHODS } from './management-control.js';
import { userSkillsDirOf } from './user-skills.js';

export const SKILL_CONTROL_METHODS = [
  'skill.install-archive',
  'skill.install-dir',
  ...SKILL_MANAGEMENT_METHODS,
] as const;

const STAGING_PREFIX = 'topos-skill-upload-';
const UNSAFE_NAME_CHARS = '<>:"|?*{}';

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

function uploadNameOf(raw: string): string | undefined {
  const base = path.posix.basename(raw.replaceAll('\\', '/')).trim();
  if (base === '' || base === '.' || base === '..') {
    return undefined;
  }
  const safe = [...base]
    .map((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code < 0x20 || code === 0x7f || UNSAFE_NAME_CHARS.includes(character)
        ? '_'
        : character;
    })
    .join('');
  return safe === '' ? undefined : safe;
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

export async function handleSkillControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method === 'skill.install-archive') {
    return installArchive(context, params);
  }
  if (method === 'skill.install-dir') {
    return install(context, requiredString(params, 'source'), params);
  }
  if (SKILL_MANAGEMENT_METHODS.includes(method as (typeof SKILL_MANAGEMENT_METHODS)[number])) {
    return handleSkillManagement(context, method, params);
  }
  throw new ControlError('UNKNOWN_METHOD', `未知方法 ${method}`, { rpcCode: -32601 });
}

export const skillControl = controlContribution(SKILL_CONTROL_METHODS, handleSkillControl);
