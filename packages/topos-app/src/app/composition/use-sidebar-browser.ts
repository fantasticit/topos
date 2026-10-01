import { useCallback, useEffect, useState } from 'react';

import {
  browserUrlOf,
  createBrowserNavigation,
  moveBrowserNavigation,
  navigateBrowser,
  normalizeBrowserAddress,
  reloadBrowser,
  type BrowserAddressError,
  type BrowserNavigation,
} from '@/features/conversation/model/browser-navigation.js';
import type { PagePreviewState } from '@/features/conversation/index.js';

export interface SidebarBrowserState {
  readonly url: string | null;
  readonly address: string;
  readonly revision: number;
  readonly canBack: boolean;
  readonly canForward: boolean;
  readonly error: BrowserAddressError | null;
  readonly setAddress: (value: string) => void;
  readonly submit: () => void;
  readonly back: () => void;
  readonly forward: () => void;
  readonly reload: () => void;
}

interface BrowserStore {
  readonly sessionId: string | null;
  readonly navigation: BrowserNavigation;
  readonly address: string;
  readonly error: BrowserAddressError | null;
  readonly consumedRequest: string | null;
}

function emptyStore(sessionId: string | null): BrowserStore {
  return {
    sessionId,
    navigation: createBrowserNavigation(),
    address: '',
    error: null,
    consumedRequest: null,
  };
}

function storeFor(store: BrowserStore, sessionId: string | null): BrowserStore {
  return store.sessionId === sessionId ? store : emptyStore(sessionId);
}

function requestKey(page: PagePreviewState | null): string | null {
  return page === null ? null : `${page.sessionId}:${String(page.opened)}`;
}

export function useSidebarBrowser(props: {
  readonly sessionId: string | null;
  readonly requestedPage: PagePreviewState | null;
}): SidebarBrowserState {
  const [stored, setStored] = useState<BrowserStore>(() => emptyStore(props.sessionId));
  const current = storeFor(stored, props.sessionId);
  const requestedKey = requestKey(props.requestedPage);
  const requestedUrl = props.requestedPage?.url;

  useEffect(() => {
    setStored((value) => storeFor(value, props.sessionId));
  }, [props.sessionId]);
  useEffect(() => {
    if (requestedKey === null || requestedUrl === undefined) {
      return;
    }
    setStored((value) => {
      const base = storeFor(value, props.sessionId);
      if (base.consumedRequest === requestedKey) {
        return base;
      }
      return {
        ...base,
        navigation: navigateBrowser(base.navigation, requestedUrl),
        address: requestedUrl,
        error: null,
        consumedRequest: requestedKey,
      };
    });
  }, [props.sessionId, requestedKey, requestedUrl]);

  const setAddress = useCallback(
    (value: string) => {
      setStored((storedValue) => ({
        ...storeFor(storedValue, props.sessionId),
        address: value,
        error: null,
      }));
    },
    [props.sessionId],
  );
  const submit = useCallback(() => {
    const result = normalizeBrowserAddress(current.address);
    setStored((value) => {
      const base = storeFor(value, props.sessionId);
      if (!result.ok) {
        return { ...base, error: result.error };
      }
      return {
        ...base,
        navigation: navigateBrowser(base.navigation, result.url),
        address: result.url,
        error: null,
      };
    });
  }, [current.address, props.sessionId]);
  const move = useCallback(
    (offset: -1 | 1) => {
      setStored((value) => {
        const base = storeFor(value, props.sessionId);
        const navigation = moveBrowserNavigation(base.navigation, offset);
        return {
          ...base,
          navigation,
          address: browserUrlOf(navigation) ?? '',
          error: null,
        };
      });
    },
    [props.sessionId],
  );
  const reload = useCallback(() => {
    setStored((value) => {
      const base = storeFor(value, props.sessionId);
      return { ...base, navigation: reloadBrowser(base.navigation) };
    });
  }, [props.sessionId]);

  return {
    url: browserUrlOf(current.navigation),
    address: current.address,
    revision: current.navigation.revision,
    canBack: current.navigation.canBack,
    canForward: current.navigation.canForward,
    error: current.error,
    setAddress,
    submit,
    back: () => move(-1),
    forward: () => move(1),
    reload,
  };
}
