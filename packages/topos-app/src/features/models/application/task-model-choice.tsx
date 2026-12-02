import type { ListedModelChannel } from '@/platform/host/contracts/model-listings.js';
import {
  createContext,
  useCallback,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import type { HostBridge } from '@/platform/host/contracts/host-bridge.js';
import type { ModelSelection } from '@topos/ui/features/models/model/model-selection.js';

interface Choices {
  values: Map<string, ModelSelection>;
  listeners: Set<() => void>;
}
const owners = new WeakMap<HostBridge, Choices>();
function choicesFor(bridge: HostBridge) {
  let choices = owners.get(bridge);
  if (choices === undefined) {
    choices = { values: new Map(), listeners: new Set() };
    owners.set(bridge, choices);
  }
  return choices;
}
/** 选择属于这代连接与工作区/任务；换用户连接不会继承旧选择。 */
export function rememberTaskModel(
  bridge: HostBridge,
  workspaceId: string,
  sessionId: string | null,
  selection: ModelSelection,
) {
  const choices = choicesFor(bridge);
  choices.values.set(JSON.stringify([workspaceId, sessionId]), selection);
  for (const listener of choices.listeners) {
    listener();
  }
}

export function clearDraftTaskModel(bridge: HostBridge, workspaceId: string) {
  const choices = choicesFor(bridge);
  choices.values.delete(JSON.stringify([workspaceId, null]));
  for (const listener of choices.listeners) {
    listener();
  }
}
const Bridge = createContext<HostBridge | undefined>(undefined);
const Channels = createContext<readonly ListedModelChannel[]>([]);
export const useModelChannels = () => useContext(Channels);
export function ModelRuntimeProvider(props: {
  bridge: HostBridge | undefined;
  channels?: readonly ListedModelChannel[] | undefined;
  children: ReactNode;
}) {
  return (
    <Bridge.Provider value={props.bridge}>
      <Channels.Provider value={props.channels ?? []}>{props.children}</Channels.Provider>
    </Bridge.Provider>
  );
}
export function useTaskModelChoice(workspaceId: string, sessionId: string | null) {
  const bridge = useContext(Bridge);
  const key = JSON.stringify([workspaceId, sessionId]);
  const subscribe = useCallback(
    (listener: () => void) => {
      if (bridge === undefined) {
        return () => undefined;
      }
      const owner = choicesFor(bridge);
      owner.listeners.add(listener);
      return () => {
        owner.listeners.delete(listener);
      };
    },
    [bridge],
  );
  const read = useCallback(
    () => (bridge === undefined ? undefined : choicesFor(bridge).values.get(key)),
    [bridge, key],
  );
  const selection = useSyncExternalStore(subscribe, read, read);
  return {
    bridge,
    workspaceId,
    sessionId,
    selection,
    onChange: (next: ModelSelection) => {
      if (bridge !== undefined) {
        rememberTaskModel(bridge, workspaceId, sessionId, next);
      }
    },
  };
}
type Scope = ReturnType<typeof useTaskModelChoice>;
const TaskModel = createContext<Scope | null>(null);
export function TaskModelScope(props: { value: Scope; children: ReactNode }) {
  return <TaskModel.Provider value={props.value}>{props.children}</TaskModel.Provider>;
}
export function useTaskModelScope() {
  return useContext(TaskModel);
}
