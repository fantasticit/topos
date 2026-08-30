import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  assertSafePathSegment,
  describeAsset,
  USER_SKILLS_DIRNAME,
  type PluginControlContext,
  type WorkspaceContext,
} from '@topos/core';
import { isArchiveFile } from '@topos/core/protocol';
import { workspaceSkillSource } from './runtime.js';
import { createNodeSkillSource } from './source.js';
import { createBuiltinSkills, createUserSkills } from './assets.js';
import { installSkills } from './install.js';
import { dormantExpertSkills } from './package-skills.js';

export const SKILL_CONTROL_METHODS = [
  'list',
  'read',
  'write',
  'remove',
  'install',
  'install-dir',
  'dormant',
  'reserved-command-names',
] as const;

export class SkillControlError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly rpcCode = -32602,
  ) {
    super(message);
    this.name = 'SkillControlError';
  }
}

function requiredString(params: Readonly<Record<string, unknown>>, field: string): string {
  const value = params[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new SkillControlError('INVALID_PARAMS', `${field} 必须是非空字符串。`);
  }
  return value;
}

async function workspaceOf(
  context: PluginControlContext,
  params: Readonly<Record<string, unknown>>,
): Promise<WorkspaceContext> {
  const raw = context.adapters.host;
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !('openWorkspace' in raw) ||
    typeof raw.openWorkspace !== 'function'
  ) {
    throw new SkillControlError(
      'PLUGIN_ADAPTER_MISSING',
      '当前宿主未提供工作区服务。请重启后台服务后重试。',
    );
  }
  const facts = raw as {
    readonly selectedWorkspaceId?: string | null;
    openWorkspace(id: string): Promise<WorkspaceContext>;
  };
  const id = params.workspaceId ?? facts.selectedWorkspaceId;
  if (typeof id !== 'string' || id === '') {
    throw new SkillControlError('WORKSPACE_REQUIRED', '请先选择工作空间，再管理技能。');
  }
  return facts.openWorkspace(id);
}

async function removableLayer(workspace: WorkspaceContext, name: string) {
  const userRoot = path.join(workspace.process.home, USER_SKILLS_DIRNAME);
  const layers = [
    {
      origin: 'workspace' as const,
      root: workspace.scope.paths.skills,
      source: createNodeSkillSource({ dir: workspace.scope.paths.skills }),
    },
    { origin: 'user' as const, root: userRoot, source: createUserSkills(workspace.process.home) },
  ];
  for (const layer of layers) {
    const directory = await layer.source.dirOf?.(name);
    if (directory !== undefined && directory !== null) {
      return { ...layer, directory };
    }
  }
  return undefined;
}

async function listSkills(workspace: WorkspaceContext) {
  const source = workspaceSkillSource(workspace);
  return Promise.all(
    (await source.list()).map(async (name) => {
      const body = await source.load(name).catch(() => null);
      const description = body === null ? undefined : describeAsset(body);
      const layer = await removableLayer(workspace, name);
      return {
        name,
        ...(description === undefined ? {} : { description }),
        ...(layer === undefined ? {} : { origin: layer.origin, removable: true }),
      };
    }),
  );
}

async function removeSkill(workspace: WorkspaceContext, name: string) {
  const layer = await removableLayer(workspace, name);
  if (layer === undefined) {
    throw new SkillControlError(
      'ASSET_NOT_REMOVABLE',
      `无法删除技能 ${name}。请只删除用户或当前工作区安装的技能。`,
    );
  }
  const relative = path.relative(path.resolve(layer.root), path.resolve(layer.directory));
  if (
    relative === '' ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new SkillControlError('CONTRACT', '拒绝删除不在受管目录中的内容。');
  }
  await rm(path.resolve(layer.directory), { recursive: true });
  return { name, origin: layer.origin, removed: true };
}

async function install(
  context: PluginControlContext,
  params: Readonly<Record<string, unknown>>,
  source: string,
) {
  const installed = await installSkills({
    source,
    skillsDir: path.join(context.process.home, USER_SKILLS_DIRNAME),
    force: params.force === true,
    ...(params.as === undefined ? {} : { as: requiredString(params, 'as') }),
  });
  return { installed };
}

function uploadName(raw: string): string {
  const base = path.posix.basename(raw.replaceAll('\\', '/')).trim();
  if (base === '' || base === '.' || base === '..') {
    throw new SkillControlError('INVALID_PARAMS', '该文件名无法保存。请重命名后重试。');
  }
  return [...base]
    .map((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return code < 0x20 || code === 0x7f || '<>:"|?*'.includes(ch) ? '_' : ch;
    })
    .join('');
}

async function installArchive(
  context: PluginControlContext,
  params: Readonly<Record<string, unknown>>,
) {
  const name = uploadName(requiredString(params, 'name'));
  if (!isArchiveFile(name)) {
    throw new SkillControlError(
      'INVALID_PARAMS',
      '文件不是受支持的压缩包。请选择 .zip、.tar.gz 或 .tgz 文件，或使用目录安装。',
    );
  }
  const bytes = requiredString(params, 'bytes');
  const staging = await mkdtemp(path.join(tmpdir(), 'topos-skill-upload-'));
  try {
    const target = path.join(staging, name);
    await writeFile(target, Buffer.from(bytes, 'base64'));
    return await install(context, params, target);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export async function runSkillControl(
  context: PluginControlContext,
  method: string,
  params: Readonly<Record<string, unknown>>,
): Promise<unknown> {
  if (method === 'reserved-command-names') {
    if (typeof params.workspaceId === 'string') {
      return workspaceSkillSource(await workspaceOf(context, params)).list();
    }
    return [
      ...new Set([
        ...(await createBuiltinSkills().list()),
        ...(await createUserSkills(context.process.home).list()),
      ]),
    ];
  }
  if (method === 'dormant') {
    return dormantExpertSkills(context);
  }
  if (method === 'install') {
    return installArchive(context, params);
  }
  if (method === 'install-dir') {
    return install(context, params, requiredString(params, 'source'));
  }
  const workspace = await workspaceOf(context, params);
  if (method === 'list') {
    return listSkills(workspace);
  }
  const name = assertSafePathSegment(requiredString(params, 'name'), 'skill');
  if (method === 'remove') {
    return removeSkill(workspace, name);
  }
  if (method === 'read') {
    const body = await workspaceSkillSource(workspace).load(name);
    if (body === null) {
      throw new SkillControlError('ASSET_MISSING', `找不到技能 ${name}。请刷新列表后重试。`);
    }
    return { name, body };
  }
  if (method === 'write') {
    await context.process.docs.write(
      path.join(workspace.scope.paths.skills, name, 'SKILL.md'),
      requiredString(params, 'body'),
    );
    return { name };
  }
  throw new SkillControlError('UNKNOWN_METHOD', `未知方法 ${method}`, -32601);
}
