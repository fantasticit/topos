/** 目录、阅读与定义引用共用的浏览器安全契约。 */
export const SKILL_CATEGORIES = [
  'integration',
  'automation',
  'research',
  'development',
  'productivity',
  'communication',
  'creative',
  'knowledge',
  'agent',
  'operations',
  'security',
  'finance',
  'life',
] as const;
export type SkillCategory = (typeof SKILL_CATEGORIES)[number];
export interface PublishedSkillRef {
  readonly kind: 'catalog';
  /** sha256(JSON.stringify(['catalog-entry-v1', catalogId, entryId]))，逐条目稳定。 */
  readonly sourceId: string;
  readonly entryId: string;
  readonly digest: string;
}
export type SkillResourceRef =
  | PublishedSkillRef
  | {
      readonly kind: 'local';
      readonly origin: 'builtin' | 'user' | 'workspace';
      readonly name: string;
      readonly workspaceId?: string;
    };
export type SkillInstallScope =
  | { readonly kind: 'user' }
  | {
      readonly kind: 'workspace';
      readonly workspaceId: string;
    };
export interface CatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly displayName: string;
  readonly directory: string;
  readonly categories: readonly SkillCategory[];
  readonly unrecognizedCategories?: readonly string[];
  readonly description?: string;
  readonly author?: string;
  readonly version?: string;
  readonly updatedAt?: string;
  readonly sourceUrl?: string;
}
export interface CatalogDocument {
  readonly version: 1;
  readonly id: string;
  readonly title: string;
  readonly entries: readonly CatalogEntry[];
}
export interface CatalogItem extends Omit<CatalogEntry, 'directory' | 'id'> {
  readonly resource: PublishedSkillRef;
  readonly catalogId: string;
  readonly catalogTitle: string;
}
export interface SkillFile {
  readonly path: string;
  readonly bytes: number;
}
export interface SkillCopyReceipt {
  readonly version: 1;
  readonly copyId: string;
  readonly name: string;
  readonly displayName: string;
  readonly scope: SkillInstallScope;
  readonly from: PublishedSkillRef;
  readonly declaredVersion?: string;
  readonly installedAt: string;
  readonly operationId: string;
  readonly resource: SkillResourceRef;
}
/** 与定义端交换的来源字段；版本缺席必须为 null。 */
export interface DefinitionSkillSource {
  readonly snapshot: { readonly digest: string; readonly body: string };
  readonly providerId: string;
  readonly sourceId: string;
  readonly version: string | null;
  readonly digest: string;
  readonly scope: 'user';
  readonly displayName: string;
}
