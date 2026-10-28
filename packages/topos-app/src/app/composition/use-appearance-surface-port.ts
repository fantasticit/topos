import { useMemo } from 'react';

import type { AppAction, AppState } from '@/app/composition/app-state.js';
import { appearanceSurfacePortOf } from '@/app/composition/appearance-surface-port.js';
import type { PreferenceService } from '@/features/preferences/model/index.js';

export function useAppearanceSurfacePort(
  state: AppState,
  dispatch: (action: AppAction) => void,
  service: PreferenceService | undefined,
) {
  return useMemo(
    () =>
      appearanceSurfacePortOf(
        state,
        dispatch,
        service?.pushAppearance ?? (() => Promise.reject(new Error('外观设置暂时无法保存。'))),
      ),
    [state, dispatch, service],
  );
}
