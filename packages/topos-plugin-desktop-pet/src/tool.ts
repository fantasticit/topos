import crypto from 'node:crypto';
import path from 'node:path';

import type { Tool, ToolContext, ToolInputSchema, ToolResult } from '@topos/core';
import { stringField, toolFailure } from '@topos/core/extension';
import { guardReadPath, guardWriteMode } from '@topos/core/tool-guard';

import {
  installUserPet,
  motionManifestProblem,
  petManifestProblem,
  petVersionFieldProblem,
  type StoredDesktopPet,
  type StoredPetMotion,
} from './store.js';

export const DESKTOP_PET_INSTALL_TOOL_NAME = 'desktop_pet_install';

export function releaseManifestProblem(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return 'release.json 必须是对象。';
  }
  return petVersionFieldProblem(value as Record<string, unknown>, 'release.json');
}

const SCHEMA: ToolInputSchema = {
  type: 'object',
  properties: {
    directory: {
      type: 'string',
      description: '工作区内已经完成校验的 Topos 宠物包目录。',
    },
  },
  required: ['directory'],
};

export function createDesktopPetInstallTool(
  home: string,
  onInstalled?: ((pet: StoredDesktopPet) => void) | undefined,
): Tool {
  return {
    name: DESKTOP_PET_INSTALL_TOOL_NAME,
    description:
      '把工作区内已完成视觉确认和 Topos 协议校验的桌面宠物包安装到用户宠物库。' +
      '不要用它绕过确认或质量检查；安装后宠物会出现在设置的“我的宠物”列表中。',
    inputSchema: SCHEMA,
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      const denied = guardWriteMode(context.policy, DESKTOP_PET_INSTALL_TOOL_NAME);
      if (denied !== undefined) {
        return denied;
      }
      const directory = stringField(input, 'directory');
      if (directory === undefined || directory.trim() === '') {
        return toolFailure('invalid-input', 'directory 必须是工作区内的宠物包目录。');
      }
      const manifestPath = guardReadPath(context, path.join(directory, 'pet.json'));
      if (manifestPath.kind === 'rejected') {
        return manifestPath.result;
      }
      const sheetPath = guardReadPath(context, path.join(directory, 'spritesheet.webp'));
      if (sheetPath.kind === 'rejected') {
        return sheetPath.result;
      }
      try {
        const manifest = JSON.parse(await context.fs.readFile(manifestPath.path)) as unknown;
        const spritesheet = await context.fs.readBytes(sheetPath.path);
        const native = await readNativeMotionPackage(context, directory, manifest);
        await verifyReleasePackage(context, directory, manifest, native);
        const pet = await installUserPet(home, {
          manifest,
          spritesheet,
          motion: native.motion,
          strips: native.strips,
        });
        onInstalled?.(pet);
        return { ok: true, output: `已安装桌面宠物“${pet.name}”（${pet.id}）。` };
      } catch (error) {
        return toolFailure(
          'invalid-input',
          `桌面宠物包未安装：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    },
  };
}

async function verifyReleasePackage(
  context: ToolContext,
  directory: string,
  manifest: unknown,
  native: { readonly motion: unknown },
): Promise<void> {
  const releasePath = guardReadPath(context, path.join(directory, 'release.json'));
  if (releasePath.kind === 'rejected') {
    throw new Error('无权校验 release.json。');
  }
  let release: unknown;
  try {
    release = JSON.parse(await context.fs.readFile(releasePath.path)) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error('release.json 不是有效 JSON。');
    }
    throw new Error('Topos 宠物包必须包含 release.json。');
  }
  const releaseProblem = releaseManifestProblem(release);
  if (releaseProblem !== undefined) {
    throw new Error(releaseProblem);
  }
  const row = release as Record<string, unknown>;
  const manifestRow = manifest as Record<string, unknown>;
  const motion = native.motion as StoredPetMotion;
  const actionFiles = motion.actions.map((item) => item.strip);
  const files = ['pet.json', 'spritesheet.webp', 'motion.json', ...actionFiles];
  const hashes = row.files;
  if (
    row.petId !== manifestRow.id ||
    row.renderer !== motion?.renderer ||
    typeof hashes !== 'object' ||
    hashes === null ||
    Object.keys(hashes).sort().join('\n') !== [...files].sort().join('\n')
  ) {
    throw new Error('release.json 与宠物包文件集合不一致。');
  }
  for (const relative of files) {
    const guarded = guardReadPath(context, path.join(directory, relative));
    if (guarded.kind === 'rejected') {
      throw new Error(`无权校验 ${relative}。`);
    }
    const bytes = await context.fs.readBytes(guarded.path);
    const actual = crypto.createHash('sha256').update(bytes).digest('hex');
    if ((hashes as Record<string, unknown>)[relative] !== actual) {
      throw new Error(`release.json 的 ${relative} SHA-256 不匹配。`);
    }
  }
}

async function readNativeMotionPackage(
  context: ToolContext,
  directory: string,
  manifest: unknown,
): Promise<{
  readonly motion: unknown;
  readonly strips: Readonly<Record<string, Uint8Array>>;
}> {
  const manifestProblem = petManifestProblem(manifest);
  if (manifestProblem !== undefined) {
    throw new Error(manifestProblem);
  }
  const motionPath = guardReadPath(context, path.join(directory, 'motion.json'));
  if (motionPath.kind === 'rejected') {
    throw new Error('无权读取 motion.json。');
  }
  const motion = JSON.parse(await context.fs.readFile(motionPath.path)) as unknown;
  const problem = motionManifestProblem(motion);
  if (problem !== undefined) {
    throw new Error(problem);
  }
  const stored = motion as StoredPetMotion;
  const files = stored.actions.map((action) => action.strip);
  const entries: [string, Uint8Array][] = [];
  for (const relative of files) {
    const mediaPath = guardReadPath(context, path.join(directory, relative));
    if (mediaPath.kind === 'rejected') {
      throw new Error(`无权读取 ${relative}。`);
    }
    entries.push([relative, await context.fs.readBytes(mediaPath.path)]);
  }
  return { motion, strips: Object.fromEntries(entries) };
}
