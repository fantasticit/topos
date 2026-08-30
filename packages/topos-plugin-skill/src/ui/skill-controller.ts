import type { UiControlProxy } from '@topos/ui-extension';
import type { SkillInstallRequest } from './skill-install.js';

export interface SkillEntry {
  readonly name: string;
  readonly description?: string | undefined;
  readonly origin?: 'workspace' | 'user' | undefined;
  readonly removable?: boolean | undefined;
}
export interface SkillSnapshot {
  readonly skills: readonly SkillEntry[];
  readonly error?: string | undefined;
}
export const owner = '@topos/plugin-skill';
function skillsOf(raw: unknown): readonly SkillEntry[] {
  if (!Array.isArray(raw)) {
    throw new Error('技能目录返回了无法识别的数据。请刷新后重试。');
  }
  return raw.flatMap((item): SkillEntry[] => {
    if (typeof item === 'string') {
      return [{ name: item }];
    }
    if (typeof item !== 'object' || item === null || typeof item.name !== 'string') {
      return [];
    }
    return [
      {
        name: item.name,
        ...(typeof item.description === 'string' ? { description: item.description } : {}),
        ...(item.origin === 'workspace' || item.origin === 'user' ? { origin: item.origin } : {}),
        ...(typeof item.removable === 'boolean' ? { removable: item.removable } : {}),
      },
    ];
  });
}
export function createSkillController(control: UiControlProxy, workspaceId: string) {
  let snapshot: SkillSnapshot = { skills: [] };
  const listeners = new Set<() => void>();
  const scope = workspaceId === '' ? {} : { workspaceId };
  const publish = (next: SkillSnapshot): void => {
    snapshot = next;
    for (const listener of listeners) {
      listener();
    }
  };
  const refresh = async (): Promise<void> => {
    try {
      publish({ skills: skillsOf(await control.call(`${owner}.list`, scope)) });
    } catch (error) {
      publish({ ...snapshot, error: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  };
  return {
    snapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh,
    async read(name: string): Promise<string> {
      const raw = await control.call(`${owner}.read`, { ...scope, name });
      if (
        typeof raw !== 'object' ||
        raw === null ||
        !('body' in raw) ||
        typeof raw.body !== 'string'
      ) {
        throw new Error('技能正文无法读取。请刷新后重试。');
      }
      return raw.body;
    },
    async write(name: string, body: string): Promise<void> {
      await control.call(`${owner}.write`, { ...scope, name, body });
      await refresh();
    },
    async remove(name: string): Promise<void> {
      await control.call(`${owner}.remove`, { ...scope, name });
      await refresh();
    },
    async install(request: SkillInstallRequest): Promise<readonly string[]> {
      const raw =
        request.kind === 'path'
          ? await control.call(`${owner}.install-dir`, {
              source: request.source,
              force: request.force,
            })
          : await control.call(`${owner}.install`, {
              name: request.fileName,
              bytes: request.base64Bytes,
              force: request.force,
            });
      if (
        typeof raw !== 'object' ||
        raw === null ||
        !('installed' in raw) ||
        !Array.isArray(raw.installed)
      ) {
        throw new Error('安装结果无法确认。请刷新技能目录后重试。');
      }
      await refresh();
      return raw.installed.filter((name): name is string => typeof name === 'string');
    },
  };
}
export type SkillController = ReturnType<typeof createSkillController>;
