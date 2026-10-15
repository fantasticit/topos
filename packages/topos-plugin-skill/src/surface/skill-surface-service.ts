import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { skillSurfaceItemsOf, type SkillSurfaceItem } from '../browser.js';

interface InstalledReply {
  readonly installed: readonly string[];
}

function installedOf(value: unknown): InstalledReply {
  const installed = (value as { readonly installed?: unknown } | null)?.installed;
  if (!Array.isArray(installed) || !installed.every((name) => typeof name === 'string')) {
    throw new Error('后台服务未返回已安装的技能列表，无法确认本次安装是否成功。');
  }
  return { installed } as InstalledReply;
}

function bodyOf(value: unknown): string {
  const body = (value as { readonly body?: unknown } | null)?.body;
  if (typeof body !== 'string') {
    throw new Error('后台服务未返回技能正文。请刷新目录后重试。');
  }
  return body;
}

function avatarDataOf(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  return typeof row.mediaType === 'string' && typeof row.bytes === 'string'
    ? `data:${row.mediaType};base64,${row.bytes}`
    : undefined;
}

export interface SkillSurfaceService {
  list(workspaceId: string): Promise<readonly SkillSurfaceItem[]>;
  read(workspaceId: string, name: string): Promise<string>;
  write(workspaceId: string, name: string, body: string): Promise<void>;
  remove(workspaceId: string, name: string): Promise<void>;
  installArchive(file: File, force: boolean): Promise<readonly string[]>;
  avatar(workspaceId: string, item: SkillSurfaceItem): Promise<string | undefined>;
  use(name: string): Promise<void>;
}

async function base64Of(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const parts: string[] = [];
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize)));
  }
  return btoa(parts.join(''));
}

export function createSkillSurfaceService(client: PluginSurfaceClient): SkillSurfaceService {
  const service: SkillSurfaceService = {
    async list(workspaceId) {
      return skillSurfaceItemsOf(await client.callControl('skill.list', { workspaceId }));
    },
    async read(workspaceId, name) {
      return bodyOf(await client.callControl('skill.read', { workspaceId, name }));
    },
    async write(workspaceId, name, body) {
      await client.callControl('skill.write', { workspaceId, name, body });
    },
    async remove(workspaceId, name) {
      await client.callControl('skill.remove', { workspaceId, name });
    },
    async installArchive(file, force) {
      return installedOf(
        await client.callControl('skill.install-archive', {
          name: file.name,
          bytes: await base64Of(file),
          force,
        }),
      ).installed;
    },
    async avatar(workspaceId, item) {
      return item.avatar === undefined
        ? undefined
        : avatarDataOf(
            await client.callControl('skill.avatar', {
              workspaceId,
              name: item.name,
              path: item.avatar.path,
            }),
          );
    },
    async use(name) {
      await client.call('conversation.create', { prompt: `@skill{${name}}` });
    },
  };
  return Object.freeze(service);
}
