import { useSyncExternalStore } from 'react';
import {
  readHomeSuggestionsHidden,
  saveHomeSuggestionsHidden,
  subscribeHomeSuggestions,
} from '../data/home-suggestions-storage.js';

export function useHomeSuggestions() {
  const hidden = useSyncExternalStore(
    subscribeHomeSuggestions,
    readHomeSuggestionsHidden,
    () => false,
  );
  return { hidden, setHidden: saveHomeSuggestionsHidden };
}
