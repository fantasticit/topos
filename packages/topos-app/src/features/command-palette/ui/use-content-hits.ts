import { useEffect, useState } from 'react';

import type { PaletteContentHit } from '../model/palette-results.js';
import type { PaletteScope } from '../model/palette-types.js';

/**
 * 去宿主搜任务正文。`workspaceIds` 不给即全部工作区。
 * 失败就抛：面板把它当作"没有正文命中"，标题匹配照常。
 */
export type SearchTaskContent = (
  query: string,
  workspaceIds: readonly string[] | undefined,
) => Promise<readonly PaletteContentHit[]>;

/**
 * 输入停顿这么久才去搜正文。正文搜索要逐条读任务历史，比标题匹配贵得多，
 * 不能跟着每一次按键跑。
 */
const CONTENT_SEARCH_DELAY_MS = 250;

const NONE: readonly PaletteContentHit[] = [];

/**
 * 命令面板的正文命中。只在「全部」与「任务」两档搜；关键词一变，上一次的结果立刻
 * 作废（按键与应答交错时不把旧词的命中挂到新词底下）。
 */
export function useContentHits(input: {
  readonly open: boolean;
  readonly query: string;
  readonly scope: PaletteScope;
  readonly workspaceId: string;
  readonly allWorkspaces: boolean;
  readonly search: SearchTaskContent | undefined;
}): readonly PaletteContentHit[] {
  const { open, scope, workspaceId, allWorkspaces, search } = input;
  const needle = input.query.trim();
  const active =
    open && search !== undefined && needle !== '' && (scope === 'all' || scope === 'task');
  const key = JSON.stringify([needle, allWorkspaces ? null : workspaceId]);
  const [found, setFound] = useState<{ readonly key: string; readonly hits: typeof NONE }>({
    key: '',
    hits: NONE,
  });
  useEffect(() => {
    if (!active) {
      return undefined;
    }
    let dropped = false;
    const timer = setTimeout(() => {
      search(needle, allWorkspaces ? undefined : [workspaceId])
        .then((hits) => {
          if (!dropped) {
            setFound({ key, hits });
          }
        })
        .catch(() => {
          if (!dropped) {
            setFound({ key, hits: NONE });
          }
        });
    }, CONTENT_SEARCH_DELAY_MS);
    return () => {
      dropped = true;
      clearTimeout(timer);
    };
  }, [active, key, needle, allWorkspaces, workspaceId, search]);
  return active && found.key === key ? found.hits : NONE;
}
