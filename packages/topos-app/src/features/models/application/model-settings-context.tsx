import { createContext, useContext, type ReactNode } from 'react';
import type { ModelSettingsPort } from '../model/model-management.js';

const ModelSettingsContext = createContext<ModelSettingsPort>({
  run: undefined,
  models: [],
  channels: [],
  currentModelId: null,
});
export function ModelSettingsProvider(props: { value: ModelSettingsPort; children: ReactNode }) {
  return (
    <ModelSettingsContext.Provider value={props.value}>
      {props.children}
    </ModelSettingsContext.Provider>
  );
}
export function useModelSettingsPort() {
  return useContext(ModelSettingsContext);
}
