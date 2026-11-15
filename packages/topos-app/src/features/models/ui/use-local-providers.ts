import { useEffect, useState } from 'react';

import { localProvidersOf, type ModelProvider } from '../model/model-providers.js';
import type { ModelAction } from './model-profile-update.js';

export function useLocalProviders(run: ModelAction, enabled: boolean): readonly ModelProvider[] {
  const [providers, setProviders] = useState<readonly ModelProvider[]>([]);
  useEffect(() => {
    if (!enabled) {
      return;
    }
    let active = true;
    void run('model.catalog.local-providers', {}).then(
      (result) => {
        if (active) {
          setProviders(localProvidersOf(result));
        }
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [enabled, run]);
  return providers;
}
