import type { AppState } from '@/app/composition/app-state.js';
import { useStandalonePetSync } from '@/features/conversation/application/index.js';
import type { UiSession } from '@/features/conversation/model/index.js';
import {
  setStandalonePetVisible,
  STANDALONE_PET_CHANNEL,
  writeStandalonePetSnapshot,
  type StandalonePetSnapshot,
} from '@/platform/desktop/standalone-pet-window.js';

const standalonePetPort = {
  channelName: STANDALONE_PET_CHANNEL,
  setVisible: (visible: boolean) => setStandalonePetVisible(window, visible),
  writeSnapshot: (snapshot: StandalonePetSnapshot) =>
    writeStandalonePetSnapshot(window.localStorage, snapshot),
};

export function useCurrentSession(
  state: AppState,
  sessions: readonly UiSession[],
): UiSession | undefined {
  const current = sessions.find((session) => session.sessionId === state.currentSessionId);
  useStandalonePetSync(
    state.petVisible,
    state.selectedPetId,
    state.petScale,
    state.pets,
    current?.phase,
    standalonePetPort,
  );
  return current;
}
