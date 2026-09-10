import { useEffect } from 'react';
import type { AppAction } from './app-state.js';
export function useWorkspaceSelection(
  selected: string,
  remembered: string | null,
  dispatch: (action: AppAction) => void,
) {
  useEffect(() => {
    if (selected !== '' || remembered === null) {
      return;
    }
    dispatch({ type: 'workspace', workspaceId: remembered });
  }, [selected, remembered, dispatch]);
}
