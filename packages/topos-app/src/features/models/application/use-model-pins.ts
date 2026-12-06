import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComposerModelPins } from '@topos/ui/features/models/ui/ComposerModel.js';

/**
 * 模型选择器的「已收藏」与「最近使用」（U11）。
 *
 * - **收藏落宿主**：与「设置 → 模型」里那份收藏是同一份文档（`model.favorites.*`），
 *   这里只增删、原样保留已收藏项的参数——另起一份收藏会让两处各说各的。
 * - **最近使用记在本机**：全局记录、跨会话共用；只是一份界面偏好，坏了按空处理。
 *
 * 后台服务没连上时返回 `undefined`：两组不出、星标不摆，不放点了没反应的按钮。
 */
const RECENTS_KEY = 'topos.model-recents.v1';
const RECENTS_KEPT = 10;

interface FavoriteItem {
  readonly profileId: string;
  readonly parameters: Record<string, number>;
}
interface FavoritesDoc {
  readonly revision: number;
  readonly items: readonly FavoriteItem[];
}

type Run = (method: string, params: Record<string, unknown>) => Promise<unknown>;

function favoritesOf(value: unknown): FavoritesDoc | undefined {
  const doc = value as Partial<FavoritesDoc> | null;
  if (!Number.isSafeInteger(doc?.revision) || !Array.isArray(doc?.items)) {
    return undefined;
  }
  return doc as FavoritesDoc;
}

export function readRecentModels(): readonly string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? '[]');
    return Array.isArray(value)
      ? value.filter((one): one is string => typeof one === 'string')
      : [];
  } catch {
    return [];
  }
}

function writeRecentModels(ids: readonly string[]): void {
  try {
    localStorage.setItem(RECENTS_KEY, JSON.stringify(ids));
  } catch {
    // 本机存储不可用时只影响「最近使用」这一组，不影响选择本身。
  }
}

export function useModelPins(run: Run | undefined): {
  readonly pins: ComposerModelPins | undefined;
  readonly reload: () => void;
  readonly noteUsed: (profileId: string) => void;
} {
  const [favorites, setFavorites] = useState<FavoritesDoc>();
  const [recents, setRecents] = useState(readRecentModels);
  const latest = useRef(favorites);
  latest.current = favorites;
  const reload = useCallback(() => {
    if (run === undefined) {
      return;
    }
    void run('model.favorites.list', {})
      .then((value) => setFavorites(favoritesOf(value)))
      .catch(() => undefined);
  }, [run]);
  useEffect(reload, [reload]);
  const toggle = useCallback(
    (profileId: string) => {
      const doc = latest.current;
      if (run === undefined || doc === undefined) {
        return;
      }
      const existing = doc.items.find((item) => item.profileId === profileId);
      void run('model.favorites.save', {
        revision: doc.revision,
        profileId,
        parameters: existing?.parameters ?? {},
        remove: existing !== undefined,
      })
        .then((value) => setFavorites(favoritesOf(value)))
        // 版本冲突（设置页同时改过）时重读一次，以宿主那份为准。
        .catch(reload);
    },
    [run, reload],
  );
  const noteUsed = useCallback((profileId: string) => {
    const next = [profileId, ...readRecentModels().filter((id) => id !== profileId)].slice(
      0,
      RECENTS_KEPT,
    );
    writeRecentModels(next);
    setRecents(next);
  }, []);
  const pins = useMemo<ComposerModelPins | undefined>(
    () =>
      run === undefined || favorites === undefined
        ? undefined
        : {
            favorites: favorites.items.map((item) => item.profileId),
            recents,
            onToggleFavorite: toggle,
          },
    [run, favorites, recents, toggle],
  );
  return { pins, reload, noteUsed };
}
