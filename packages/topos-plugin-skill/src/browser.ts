export const SKILL_SURFACE = {
  id: 'skills',
  capabilityId: 'skill',
  title: '技能',
  icon: 'sparkle',
} as const;

export interface SkillSurfaceItem {
  readonly name: string;
  readonly displayName?: string | undefined;
  readonly description?: string | undefined;
  readonly origin?: 'user' | 'workspace' | undefined;
  readonly preset?: boolean | undefined;
  readonly removable?: boolean | undefined;
  /** 缺省视为启用。 */
  readonly enabled?: boolean | undefined;
  /** 删除后会重新生效的同名下层版本。 */
  readonly fallback?: 'builtin' | 'user' | undefined;
  readonly avatar?: SkillSurfaceAvatar | undefined;
}

export interface SkillSurfaceAvatar {
  readonly workspaceId: string;
  readonly name: string;
  readonly path: string;
  readonly revision: string;
}

export interface SkillSurfaceWorkspaceListing {
  readonly currentWorkspaceId: string;
  readonly workspaces: readonly { readonly id: string; readonly name: string }[];
}

function avatarOf(value: unknown): SkillSurfaceAvatar | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  return typeof row.workspaceId === 'string' &&
    typeof row.name === 'string' &&
    typeof row.path === 'string' &&
    typeof row.revision === 'string'
    ? {
        workspaceId: row.workspaceId,
        name: row.name,
        path: row.path,
        revision: row.revision,
      }
    : undefined;
}

export function skillSurfaceItemsOf(value: unknown): readonly SkillSurfaceItem[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null) {
      return [];
    }
    const row = entry as Record<string, unknown>;
    if (typeof row.name !== 'string' || row.name.trim() === '') {
      return [];
    }
    const avatar = avatarOf(row.avatar);
    return [
      {
        name: row.name,
        ...(typeof row.displayName === 'string' ? { displayName: row.displayName } : {}),
        ...(typeof row.description === 'string' ? { description: row.description } : {}),
        ...(row.origin === 'user' || row.origin === 'workspace' ? { origin: row.origin } : {}),
        ...(typeof row.preset === 'boolean' ? { preset: row.preset } : {}),
        ...(typeof row.removable === 'boolean' ? { removable: row.removable } : {}),
        ...(typeof row.enabled === 'boolean' ? { enabled: row.enabled } : {}),
        ...(row.fallback === 'builtin' || row.fallback === 'user'
          ? { fallback: row.fallback }
          : {}),
        ...(avatar === undefined ? {} : { avatar }),
      },
    ];
  });
}

export function skillWorkspaceListingOf(value: unknown): SkillSurfaceWorkspaceListing | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const row = value as Record<string, unknown>;
  if (typeof row.currentWorkspaceId !== 'string' || !Array.isArray(row.workspaces)) {
    return null;
  }
  const workspaces = row.workspaces.flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null) {
      return [];
    }
    const workspace = entry as Record<string, unknown>;
    return typeof workspace.id === 'string' && typeof workspace.name === 'string'
      ? [{ id: workspace.id, name: workspace.name }]
      : [];
  });
  return workspaces.some((workspace) => workspace.id === row.currentWorkspaceId)
    ? { currentWorkspaceId: row.currentWorkspaceId, workspaces }
    : null;
}
