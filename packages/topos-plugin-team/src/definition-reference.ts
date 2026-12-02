/** 固定来源引用；内容及副本始终由来源插件持有。 */
export interface DefinitionSkillReference {
  readonly snapshot?: ResolvedDefinitionSkill;
  readonly referenceId: string;
  readonly providerId: string;
  readonly sourceId: string;
  readonly entryId?: string;
  readonly version: string | null;
  readonly digest: string;
  readonly scope: 'user' | 'workspace';
  readonly sourceWorkspaceId?: string;
  readonly displayName: string;
  readonly addedAt: number;
}
export interface DefinitionReferences {
  readonly version: 1;
  readonly definitionId: string;
  readonly revision: number;
  readonly references: readonly DefinitionSkillReference[];
}
export interface ResolvedDefinitionSkill {
  readonly body: string;
  readonly digest: string;
}

/** 公开来源形状；写入后由定义端规范化为 DefinitionSkillReference。 */
export interface PublishedDefinitionSkillReference {
  readonly version: 1;
  readonly kind: 'skill';
  readonly snapshot?: ResolvedDefinitionSkill;
  readonly providerId: string;
  readonly sourceId: string;
  readonly entryId: string;
  readonly digest: string;
  readonly displayName: string;
  readonly declaredVersion?: string;
}
