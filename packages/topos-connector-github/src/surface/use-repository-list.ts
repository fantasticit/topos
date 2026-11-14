import { useCallback, useEffect, useRef, useState } from 'react';

import type { ItemKind, RepositoryPage } from '../reader.js';
import { AccessFailure, type RepositoryClient, type ViewQuery } from './client.js';
import { ListCache } from './list-cache.js';

type ListState = Readonly<{
  key: string;
  status: 'loading' | 'ready' | 'updating' | 'error';
  data?: RepositoryPage | undefined;
  error?: string | undefined;
}>;

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : '请稍后重试。';
}

function keyOf(query: ViewQuery): string {
  return JSON.stringify([query.project, query.repo, query.kind, query.page]);
}

export function useRepositoryList(client: RepositoryClient | undefined, query: ViewQuery | null) {
  const [cache] = useState(() => new ListCache<RepositoryPage>());
  const [state, setState] = useState<ListState>();
  const current = useRef(0);
  const [accessError, setAccessError] = useState<{
    repo: string;
    project: string | null;
    message: string;
  }>();
  const restricted = useCallback(
    (target: ViewQuery, error: AccessFailure) => {
      cache.clear();
      current.current += 1;
      setAccessError({ repo: target.repo, project: target.project, message: error.message });
    },
    [cache],
  );
  const refresh = useCallback(
    async (target: ViewQuery, force = false) => {
      if (client === undefined) {
        return;
      }
      const key = keyOf(target);
      setAccessError(undefined);
      const generation = ++current.current;
      const hit = cache.get(key);
      if (hit?.fresh && !force) {
        setState({ key, status: 'ready', data: hit.data });
        return;
      }
      setState({ key, status: hit ? 'updating' : 'loading', data: hit?.data });
      try {
        const data = await cache.load(key, () => client.list(target));
        if (current.current !== generation) {
          return;
        }
        setState({ key, status: 'ready', data });
        const other: ItemKind = target.kind === 'issues' ? 'pulls' : 'issues';
        const prefetch = { ...target, kind: other, page: 1 };
        const otherKey = keyOf(prefetch);
        if (cache.get(otherKey) === undefined) {
          void cache
            .load(otherKey, () => client.list(prefetch))
            .catch((error: unknown) => {
              if (error instanceof AccessFailure && current.current === generation) {
                restricted(target, error);
              }
            });
        }
      } catch (error) {
        if (current.current !== generation) {
          return;
        }
        if (error instanceof AccessFailure) {
          restricted(target, error);
          return;
        }
        setState({ key, status: 'error', error: messageOf(error), data: hit?.data });
      }
    },
    [cache, client, restricted],
  );
  useEffect(() => {
    if (query !== null) {
      void refresh(query);
    }
    return () => {
      current.current += 1;
    };
  }, [query, refresh]);
  const key = query === null ? '' : keyOf(query);
  const blocked =
    query !== null && accessError?.repo === query.repo && accessError.project === query.project;
  const cachedView: ListState =
    state?.key === key ? state : { key, status: 'loading', data: cache.get(key)?.data };
  const view: ListState = blocked
    ? { key, status: 'error', error: accessError.message }
    : cachedView;
  const reset = () => {
    current.current += 1;
    cache.clear();
    setState(undefined);
    setAccessError(undefined);
  };
  return {
    view,
    reset,
    reload: () => {
      if (query !== null) {
        void refresh(query, true);
      }
    },
  };
}

export function useDelayedPending(pending: boolean): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!pending) {
      setVisible(false);
      return;
    }
    const timer = window.setTimeout(() => setVisible(true), 200);
    return () => window.clearTimeout(timer);
  }, [pending]);
  return pending && visible;
}
