const STORAGE_KEY = 'topos.home-suggestions.hidden.v1';
const CHANGED_EVENT = 'topos-home-suggestions-changed';

/** 首页展示偏好属于本机界面，不进入会话或运行参数。 */
export function readHomeSuggestionsHidden(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

/** 先持久化再广播；失败交给调用方展示，不伪装成已保存。 */
export function saveHomeSuggestionsHidden(hidden: boolean): void {
  if (hidden) {
    window.localStorage.setItem(STORAGE_KEY, '1');
  } else {
    window.localStorage.removeItem(STORAGE_KEY);
  }
  window.dispatchEvent(new Event(CHANGED_EVENT));
}

export function subscribeHomeSuggestions(listener: () => void): () => void {
  const changed = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) {
      listener();
    }
  };
  window.addEventListener('storage', changed);
  window.addEventListener(CHANGED_EVENT, listener);
  return () => {
    window.removeEventListener('storage', changed);
    window.removeEventListener(CHANGED_EVENT, listener);
  };
}

export const homeSuggestionsStore = {
  read: readHomeSuggestionsHidden,
  save: saveHomeSuggestionsHidden,
  subscribe: subscribeHomeSuggestions,
};
