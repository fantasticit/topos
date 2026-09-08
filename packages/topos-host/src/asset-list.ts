import { describeAsset } from '@topos/core';
import type { SkillAvatarRef } from './skill-display.js';

/** 清单里的一条：名字、适用时机，以及可删除来源。 */
export interface ListedAsset {
  readonly name: string;
  readonly description?: string;
  readonly displayName?: string;
  readonly avatar?: SkillAvatarRef;
  readonly origin?: 'user' | 'workspace';
  readonly removable?: true;
  readonly preset?: true;
}

/** 列出名字与描述；单份正文损坏时仍保留名字，避免整份清单悄悄变短。 */
export async function describedList(
  source: {
    list(): Promise<readonly string[]>;
    load(name: string): Promise<string | null>;
  },
  extraOf: (name: string) => Promise<Omit<ListedAsset, 'description' | 'name'>> = async () => ({}),
): Promise<ListedAsset[]> {
  const names = await source.list();
  return Promise.all(
    names.map(async (name) => {
      const body = await source.load(name).catch(() => null);
      const description = body === null ? undefined : describeAsset(body);
      const extra = await extraOf(name);
      return description === undefined ? { name, ...extra } : { name, description, ...extra };
    }),
  );
}
