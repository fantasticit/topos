import type { AppAction, AppState } from '@/app/composition/app-state.js';
import { useStandalonePetSync } from '@/features/conversation/application/index.js';
import type { UiSession } from '@/features/conversation/model/index.js';
import { DESKTOP_PET_STANDALONE_CHANNEL } from '@topos/plugin-desktop-pet/browser';
import { useCallback, useEffect } from 'react';
import {
  connectStandalonePetVisibility,
  setStandalonePetVisible,
  writeStandalonePetSnapshot,
  type StandalonePetSnapshot,
} from '@/platform/desktop/standalone-pet-window.js';

const standalonePetPort = {
  channelName: DESKTOP_PET_STANDALONE_CHANNEL,
  writeSnapshot: (snapshot: StandalonePetSnapshot) =>
    writeStandalonePetSnapshot(window.localStorage, snapshot),
  setVisible: (visible: boolean) => setStandalonePetVisible(window, visible),
};

export function useCurrentSession(
  state: AppState,
  sessions: readonly UiSession[],
  dispatch: (action: AppAction) => void,
  onPetSyncError: (error: unknown) => void,
  desktopPetEnabled = true,
): UiSession | undefined {
  const current = sessions.find((session) => session.sessionId === state.currentSessionId);
  const setPetVisibility = useCallback(
    (visible: boolean) => dispatch({ type: 'pet-visibility', visible }),
    [dispatch],
  );
  useEffect(() => {
    if (!desktopPetEnabled) {
      void setStandalonePetVisible(window, false).catch(onPetSyncError);
      return undefined;
    }
    let active = true;
    let stop: () => void = () => undefined;
    void connectStandalonePetVisibility(window, setPetVisibility)
      .then((unlisten) => {
        if (active) {
          stop = unlisten;
        } else {
          unlisten();
        }
      })
      .catch(onPetSyncError);
    return () => {
      active = false;
      stop();
    };
  }, [desktopPetEnabled, onPetSyncError, setPetVisibility]);
  useStandalonePetSync(
    desktopPetEnabled && state.petVisible,
    state.selectedPetId,
    state.petScale,
    state.pets,
    current?.phase,
    standalonePetPort,
    setPetVisibility,
  );
  return current;
}
