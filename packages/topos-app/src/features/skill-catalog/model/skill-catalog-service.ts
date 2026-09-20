import { type TeamOption } from '@/features/skill-catalog/model/catalog-types.js';
import { type DormantSkills } from '@/features/skill-catalog/model/dormant-skills.js';
import { type SummonCatalog } from '@/features/skill-catalog/model/summon-catalog.js';
import { type SessionScope } from '@/features/skill-catalog/model/summon-scope.js';
import type { AgentEnvelope } from '@/platform/host/contracts/client-envelope.js';
import type { ListedAsset } from '@/platform/host/contracts/asset-listings.js';
import type { SummonRef } from '@topos/core/protocol';

export interface WorkspaceAssets {
  readonly skills: readonly ListedAsset[];
  readonly experts: readonly ListedAsset[];
  readonly workflows: readonly string[];
}

export interface SkillCatalogService {
  readonly listSummonable: (scope: { readonly workspaceId: string }) => Promise<SummonCatalog>;
  readonly currentSummon: (scope: SessionScope) => Promise<SummonRef | null>;
  readonly selectSummon: (input: SessionScope & { readonly ref: SummonRef }) => Promise<void>;
  readonly clearSummon: (scope: SessionScope) => Promise<void>;
  readonly listTeamOptions: (scope: { workspaceId: string }) => Promise<readonly TeamOption[]>;
  readonly readDormantSkills: () => Promise<DormantSkills>;
  readonly refreshAssets: (workspaceId: string) => Promise<WorkspaceAssets>;
  readonly subscribe: (listener: (envelope: AgentEnvelope) => void) => () => void;
}
