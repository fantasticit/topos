import { useMemo, useRef } from 'react';

import type { AppAction, AppState } from '@/app/composition/app-state.js';
import {
  appearanceCommitQueueOf,
  appearanceSurfacePortOf,
} from '@/app/composition/appearance-surface-port.js';
import type { PreferenceService } from '@/features/preferences/model/index.js';
import { markPersistedAppearance } from '@/features/preferences/application/index.js';

export function useAppearanceSurfacePort(
  state: AppState,
  dispatch: (action: AppAction) => void,
  service: PreferenceService | undefined,
) {
  const latestState = useRef(state);
  latestState.current = state;
  const queue = useMemo(appearanceCommitQueueOf, [dispatch, service]);
  const persist = useMemo(
    () =>
      service === undefined
        ? () => Promise.reject(new Error('外观设置暂时无法保存。'))
        : async (snapshot: Parameters<PreferenceService['pushAppearance']>[0]) => {
            await service.pushAppearance(snapshot);
            markPersistedAppearance(service, snapshot);
          },
    [service],
  );
  return useMemo(
    () =>
      appearanceSurfacePortOf(
        state,
        dispatch,
        persist,
        undefined,
        queue,
        () => latestState.current,
      ),
    [state, dispatch, persist, queue],
  );
}
