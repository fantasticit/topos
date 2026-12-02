import { createContext, useContext } from 'react';
import type { MessageAnchor, TaskRef } from '../../model/history-actions.js';
import type { TaskViewFact } from '../../model/task-view.js';
import type { useTaskResource } from './use-task-resource.js';
export interface ViewPreferences {
  style: 'list' | 'card';
  sortBy: 'activity' | 'created';
  groupBy: 'workspace' | 'date' | 'state' | 'none';
  fields: string[];
  filters: { tagIds: string[] };
}
export interface NavigationPreferences {
  orderedContributionRefs: string[];
  hiddenContributionRefs: string[];
}
export interface Management {
  facts: readonly TaskViewFact[];
  setFacts(value: readonly TaskViewFact[]): void;
  pendingReveal: { ref: TaskRef; anchor: MessageAnchor } | undefined;
  setPendingReveal(value: { ref: TaskRef; anchor: MessageAnchor } | undefined): void;
  revealNotice: string;
  setRevealNotice(value: string): void;
  entries: readonly { id: string; title: string }[];
  setEntries(value: readonly { id: string; title: string }[]): void;
  view: ReturnType<typeof useTaskResource<{ revision: number; value: ViewPreferences }>>;
  navigation: ReturnType<
    typeof useTaskResource<{ revision: number; value: NavigationPreferences }>
  >;
  dialog: string;
  open(value: string): void;
  mode: 'list' | 'inbox';
  setMode(value: 'list' | 'inbox'): void;
}
export const TaskManagementContext = createContext<Management | undefined>(undefined);
export const useTaskManagement = () => useContext(TaskManagementContext);
