import path from 'node:path';

import type { Tool, ToolContext, ToolInputSchema, ToolResult } from '@topos/core';
import { stringField, toolFailure } from '@topos/core/extension';
import { guardReadPath, guardWriteMode } from '@topos/core/tool-guard';

import {
  installUserPet,
  motionManifestProblem,
  type StoredDesktopPet,
  type StoredPetMotion,
} from './store.js';

export const DESKTOP_PET_INSTALL_TOOL_NAME = 'desktop_pet_install';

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
        const pet = installUserPet(home, { manifest, spritesheet, ...native });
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

async function readNativeMotionPackage(
  context: ToolContext,
  directory: string,
  manifest: unknown,
): Promise<{ readonly motion?: unknown; readonly strips?: Readonly<Record<string, Uint8Array>> }> {
  if (
    typeof manifest !== 'object' ||
    manifest === null ||
    (manifest as Record<string, unknown>).schemaVersion !== 2
  ) {
    return {};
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
  const actions = (motion as StoredPetMotion).actions;
  const entries: [string, Uint8Array][] = [];
  for (const action of actions) {
    const stripPath = guardReadPath(context, path.join(directory, action.strip));
    if (stripPath.kind === 'rejected') {
      throw new Error(`无权读取 ${action.strip}。`);
    }
    entries.push([action.strip, await context.fs.readBytes(stripPath.path)]);
  }
  return { motion, strips: Object.fromEntries(entries) };
}
