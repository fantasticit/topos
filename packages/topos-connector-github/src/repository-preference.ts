import { userDataDocKey, type PluginControlContext } from '@topos/plugin-node-api';

interface Preference {
  readonly root: string;
  readonly repo: string;
}

export function repositoryPreferences(context: PluginControlContext, workspaceId: string) {
  const docs = context.runtime?.docs;
  if (docs === undefined || context.userId === undefined) {
    return undefined;
  }
  const key = userDataDocKey(
    context.userId,
    'connector-github',
    `${encodeURIComponent(workspaceId)}.json`,
  );
  return {
    async read(): Promise<Preference | undefined> {
      const raw = await docs.read(key);
      try {
        const saved = JSON.parse(raw ?? 'null') as Partial<Preference> | null;
        if (typeof saved?.root === 'string' && typeof saved.repo === 'string') {
          return { root: saved.root, repo: saved.repo };
        }
      } catch {
        // 无法解析的旧偏好按首次打开处理。
      }
      return undefined;
    },
    async write(preference: Preference): Promise<void> {
      context.signal?.throwIfAborted();
      await docs.write(key, JSON.stringify(preference));
    },
  };
}
