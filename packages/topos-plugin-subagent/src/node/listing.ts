import path from 'node:path';
import { skillNameOf, type LoadedExpertPackage } from '@topos/core';
import { namespacedSkillName } from '@topos/plugin-skill';

export interface AssetListing {
  readonly kind: string;
  readonly id: string;
  readonly lead: string;
  readonly description?: string;
  readonly displayName?: string;
  readonly profession?: string;
  readonly displayDescription?: string;
  readonly category?: string;
  readonly avatar?: string;
  readonly tags: readonly string[];
  readonly quickPrompts: readonly string[];
  readonly members: readonly {
    readonly id: string;
    readonly displayName: string;
    readonly profession: string;
    readonly role: 'leader' | 'member';
    readonly avatar?: string;
  }[];
  readonly skills: readonly string[];
  readonly source: 'package' | 'team-md';
  readonly removable?: true;
  readonly providerId?: string;
}

export function managedAsset(root: string, child: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(child));
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

/** 包展示元数据不依赖宿主；团队在此返回值上补自己的成员表。 */
export function packageListing(root: string, pkg: LoadedExpertPackage): AssetListing {
  const { manifest, roster } = pkg;
  const description = manifest.description ?? roster.lead.description;
  const displayDescription = manifest.displayDescription ?? description;
  return {
    kind: manifest.kind === 'team' ? 'team' : 'expert',
    id: manifest.id,
    lead: roster.lead.name,
    description,
    displayDescription,
    ...(manifest.displayName === undefined ? {} : { displayName: manifest.displayName }),
    ...(manifest.profession === undefined ? {} : { profession: manifest.profession }),
    ...(manifest.category === undefined ? {} : { category: manifest.category }),
    ...(manifest.avatar === undefined ? {} : { avatar: manifest.avatar }),
    tags: manifest.tags ?? [],
    quickPrompts: manifest.quickPrompts ?? [],
    members: [],
    skills: manifest.skillDirs.map((dir) => namespacedSkillName(manifest.id, skillNameOf(dir))),
    source: 'package',
    ...(managedAsset(root, pkg.root) ? { removable: true, providerId: pkg.pluginId } : {}),
  };
}
