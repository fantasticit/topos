/**
 * **`@` 的针变了，就去整个工作区里检索一次。**
 *
 * 与 `use-workspace-files.ts` 并列：那一份在选择器打开时列 `uploads/`，这一份随用户
 * 敲的字去宿主检索（宿主遵守 `.gitignore`、有上限与时限）。两份结果在那边合成一张表。
 *
 * - **合并连续按键**：停顿 {@link SEARCH_DEBOUNCE_MS} 毫秒才发，避免每个字都让宿主走
 *   一遍目录树。
 * - **只认最后发出去的那一次**：早发晚归的一律丢弃（与列举那条同一个理由）。
 * - **出处随结果一起存**：换了工作区，上一个工作区的检索结果不算数。
 * - **检索失败不覆盖手上的候选**：上传与会话产物两类照常可挑，失败只意味着这一次没有
 *   新增项目文件。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import type { WorkspaceFileRow } from '../model/workspace-files.js';
import type { WorkspaceService } from '../model/workspaces-service.js';

export const SEARCH_DEBOUNCE_MS = 150;

interface Found {
  readonly service: WorkspaceService;
  readonly workspaceId: string;
  readonly files: readonly WorkspaceFileRow[];
}

const NOTHING_FOUND: readonly WorkspaceFileRow[] = [];

export function useWorkspaceFileSearch(
  service: WorkspaceService | undefined,
  workspaceId: string,
): { readonly found: readonly WorkspaceFileRow[]; readonly onSearch: (query: string) => void } {
  const [found, setFound] = useState<Found>();
  const seqRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timerRef.current), []);
  const onSearch = useCallback(
    (query: string) => {
      if (service === undefined || workspaceId === '') {
        return;
      }
      clearTimeout(timerRef.current);
      seqRef.current += 1;
      const seq = seqRef.current;
      timerRef.current = setTimeout(() => {
        void service.searchWorkspaceFiles(workspaceId, query).then(
          (files) => {
            if (seq === seqRef.current) {
              setFound({ service, workspaceId, files });
            }
          },
          () => undefined,
        );
      }, SEARCH_DEBOUNCE_MS);
    },
    [service, workspaceId],
  );
  const mine =
    found !== undefined && found.service === service && found.workspaceId === workspaceId;
  return { found: mine ? found.files : NOTHING_FOUND, onSearch };
}

/** 上传列举在前、检索结果在后，同一路径只留一份。 */
export function mergeWorkspaceRows(
  listed: readonly WorkspaceFileRow[],
  found: readonly WorkspaceFileRow[],
): readonly WorkspaceFileRow[] {
  if (found.length === 0) {
    return listed;
  }
  const seen = new Set(listed.map((row) => row.path));
  return [...listed, ...found.filter((row) => !seen.has(row.path))];
}
