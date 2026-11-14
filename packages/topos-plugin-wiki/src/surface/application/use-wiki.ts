import { useCallback, useEffect, useRef, useState } from 'react';
import type { WikiSnapshot } from '@topos/plugin-wiki/browser';
import type { WikiService } from '../model/ports.js';

export interface WikiPort {
  readonly image?: ((path: string) => Promise<string>) | undefined;
  readonly snapshot: WikiSnapshot | undefined;
  readonly loading: boolean;
  readonly error: string | undefined;
  readonly remove?: ((path: string) => Promise<void>) | undefined;
  /** 改名后的**新路径**由宿主给，不由界面拼——嵌套目录那一档两边算法容易分岔。 */
  readonly rename?: ((path: string, name: string) => Promise<string>) | undefined;
  readonly refresh: () => void;
}

export function useWiki(service: WikiService | undefined, workspaceId: string): WikiPort {
  const [state, setState] = useState<{
    workspaceId: string;
    snapshot?: WikiSnapshot;
    loading: boolean;
    error?: string;
  }>({ workspaceId, loading: true });
  const request = useRef(0);
  const currentWorkspace = useRef(workspaceId);
  currentWorkspace.current = workspaceId;
  const refresh = useCallback(() => {
    const revision = ++request.current;
    setState((previous) => ({
      workspaceId,
      loading: true,
      ...(previous.workspaceId === workspaceId && previous.snapshot !== undefined
        ? { snapshot: previous.snapshot }
        : {}),
    }));
    if (service === undefined) {
      setState((previous) => ({
        ...previous,
        loading: false,
        error: '尚未连接后台服务。请等待连接恢复后重试。',
      }));
      return;
    }
    void service
      .snapshot(workspaceId)
      .then((value) => {
        if (request.current !== revision) {
          return;
        }
        setState({ workspaceId, loading: false, snapshot: value });
      })
      .catch((error: unknown) => {
        if (request.current !== revision) {
          return;
        }
        setState((previous) => ({
          ...previous,
          loading: false,
          error: error instanceof Error ? error.message : '知识库读取失败，请重试。',
        }));
      });
  }, [service, workspaceId]);
  useEffect(() => {
    refresh();
    const onFocus = () => refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      request.current += 1;
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);
  const image = useCallback(
    async (path: string) => {
      if (service?.image === undefined) {
        throw new Error('尚未连接图片预览服务，请恢复连接后重试。');
      }
      return service.image(workspaceId, path);
    },
    [service, workspaceId],
  );
  return {
    image,
    ...(service?.remove === undefined
      ? {}
      : {
          remove: async (path: string) => {
            await service.remove?.(workspaceId, path);
            if (currentWorkspace.current === workspaceId) {
              refresh();
            }
          },
        }),
    ...(service?.rename === undefined
      ? {}
      : {
          rename: async (path: string, name: string) => {
            const next = await service.rename?.(workspaceId, path, name);
            if (currentWorkspace.current === workspaceId) {
              refresh();
            }
            return next ?? path;
          },
        }),
    snapshot: state.workspaceId === workspaceId ? state.snapshot : undefined,
    loading: state.workspaceId !== workspaceId || state.loading,
    error: state.workspaceId === workspaceId ? state.error : undefined,
    refresh,
  };
}
