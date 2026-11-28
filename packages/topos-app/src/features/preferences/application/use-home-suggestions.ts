import { createContext, useContext, useSyncExternalStore } from 'react';

export interface HomeSuggestionsStore {
  read(): boolean;
  save(hidden: boolean): void;
  subscribe(listener: () => void): () => void;
}

const unavailable: HomeSuggestionsStore = {
  read: () => false,
  save: () => {
    throw new Error('首页建议偏好未连接。');
  },
  subscribe: () => () => undefined,
};

/** 本机存储由装配层注入，应用层不依赖具体数据适配器。 */
const HomeSuggestionsContext = createContext<HomeSuggestionsStore>(unavailable);
export const HomeSuggestionsProvider = HomeSuggestionsContext.Provider;

export function useHomeSuggestions() {
  const store = useContext(HomeSuggestionsContext);
  const hidden = useSyncExternalStore(store.subscribe, store.read, () => false);
  return { hidden, setHidden: store.save };
}
