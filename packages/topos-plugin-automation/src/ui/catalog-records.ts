import type { UiCatalogProvider } from '@topos/ui-extension';

import type { LaunchpadAsset, SummonCard } from './contracts.js';

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function names(value: unknown): readonly string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((one: unknown) => {
    const item = record(one);
    const name = text(one) ?? text(item.id) ?? text(item.name);
    return name === undefined ? [] : [name];
  });
}

/** 技能目录的载荷由技能插件提供，解释规则属于这个消费者，不属于 App。 */
export function skillsFromCatalog(
  providers: readonly UiCatalogProvider[],
  workspaceId: string,
): readonly LaunchpadAsset[] {
  return providers.flatMap(({ items }) => {
    if (!Array.isArray(items)) {
      return [];
    }
    return items.flatMap((one: unknown): LaunchpadAsset[] => {
      const raw = record(one);
      const id = text(one) ?? text(raw.name);
      if (id === undefined) {
        return [];
      }
      return [
        {
          kind: 'skill',
          id,
          workspaceId,
          displayName: text(raw.displayName),
          summary: text(raw.description),
        },
      ];
    });
  });
}

function summon(raw: unknown, kind: 'expert' | 'team'): SummonCard[] {
  const item = record(raw);
  const id = text(item.id);
  if (id === undefined) {
    return [];
  }
  return [
    {
      kind,
      id,
      lead: text(item.lead) ?? id,
      members: names(item.members),
      skills: names(item.skills),
      source: item.source === 'team-md' ? 'team-md' : 'package',
      displayName: text(item.displayName),
      profession: text(item.profession),
      description: text(item.description),
    },
  ];
}

export function summonsFromCatalog(providers: readonly UiCatalogProvider[]): readonly SummonCard[] {
  return providers.flatMap(({ items }) => {
    if (Array.isArray(items)) {
      return items.flatMap((one: unknown) => {
        const kind = record(one).kind;
        return kind === 'expert' || kind === 'team' ? summon(one, kind) : [];
      });
    }
    const raw = record(items);
    const experts: unknown[] = Array.isArray(raw.experts) ? raw.experts : [];
    const teams: unknown[] = Array.isArray(raw.teams) ? raw.teams : [];
    return [
      ...experts.flatMap((one) => summon(one, 'expert')),
      ...teams.flatMap((one) => summon(one, 'team')),
    ];
  });
}
