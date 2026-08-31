import type { GenUiDocument, GenUiValue } from '../types.js';
import { walkGenUiNodes } from '../schema.js';

export interface GenUiState {
  values: Readonly<Record<string, GenUiValue>>;
  local: Readonly<Record<string, GenUiValue>>;
  status: 'idle' | 'pending' | 'success' | 'error';
}

export interface GenUiStore {
  snapshot(): GenUiState;
  subscribe(listener: () => void): () => void;
  patch(update: Partial<GenUiState>): void;
}

export interface GenUiRuntime {
  state: GenUiState;
  disabled: boolean;
  canSubmit: boolean;
  update(id: string, value: GenUiValue): void;
  updateLocal(id: string, value: GenUiValue): void;
  submit(action: string): Promise<void>;
}

const cache = new Map<string, GenUiStore>();

export function clearGenUiStateCache(): void {
  cache.clear();
}

export function createGenUiStore(document: GenUiDocument, stateKey?: string): GenUiStore {
  const cached = stateKey ? cache.get(stateKey) : undefined;
  if (cached && stateKey) {
    cache.delete(stateKey);
    cache.set(stateKey, cached);
    return cached;
  }
  let state: GenUiState = { values: initialValues(document), local: {}, status: 'idle' };
  const listeners = new Set<() => void>();
  const store: GenUiStore = {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    patch(update) {
      state = { ...state, ...update };
      for (const listener of listeners) {
        listener();
      }
    },
  };
  if (stateKey) {
    cache.set(stateKey, store);
    if (cache.size > 50) {
      cache.delete(cache.keys().next().value!);
    }
  }
  return store;
}

function initialValues(document: GenUiDocument): Record<string, GenUiValue> {
  const values: Record<string, GenUiValue> = {};
  for (const node of walkGenUiNodes(document.items)) {
    if (!('id' in node)) {
      continue;
    }
    if (node.type === 'checkbox' || node.type === 'switch') {
      values[node.id] = node.checked ?? false;
    } else if (node.type === 'slider') {
      values[node.id] = node.value ?? node.min;
    } else if (node.type === 'select') {
      values[node.id] = node.value ?? node.options[0]!;
    } else if ('value' in node) {
      values[node.id] = node.value ?? '';
    } else {
      values[node.id] = '';
    }
  }
  return values;
}
