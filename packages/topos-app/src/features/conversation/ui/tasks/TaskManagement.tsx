import { createPortal } from 'react-dom';
import { useConversationHeader } from '../conversation-header-context.js';
import {
  TaskManagementContext as Context,
  useTaskManagement,
  type ViewPreferences,
  type NavigationPreferences,
} from './task-management-context.js';
import type { TaskViewFact } from '../../model/task-view.js';
import type { TaskRef, MessageAnchor } from '../../model/history-actions.js';
import { HistoryResendStatus } from '../transcript/HistoryEditor.js';
import { useState, type ReactNode } from 'react';
import { TaskActions } from './TaskActions.js';
import { useTaskResource } from './use-task-resource.js';
import { useTaskSession } from './task-session-context.js';
import { TaskManagementDialog } from './TaskManagementDialog.js';
import { TaskOrganizationDialog } from './TaskOrganizationDialog.js';
export function TaskManagementProvider({ children }: { children: ReactNode }) {
  const [dialog, open] = useState('');
  const [facts, setFacts] = useState<readonly TaskViewFact[]>([]);
  const [pendingReveal, setPendingReveal] = useState<{ ref: TaskRef; anchor: MessageAnchor }>();
  const [revealNotice, setRevealNotice] = useState('');
  const [mode, setMode] = useState<'list' | 'inbox'>('list');
  const [entries, setEntries] = useState<readonly { id: string; title: string }[]>([]);
  const view = useTaskResource<{ revision: number; value: ViewPreferences }>(
    'task.view-preferences.get',
    { mode: mode === 'list' ? 'list' : 'inbox' },
    'connection',
  );
  const navigation = useTaskResource<{ revision: number; value: NavigationPreferences }>(
    'navigation.preferences.get',
    {},
    'connection',
  );
  return (
    <Context.Provider
      value={{
        facts,
        setFacts,
        dialog,
        open,
        mode,
        setMode,
        entries,
        setEntries,
        view,
        navigation,
        pendingReveal,
        setPendingReveal,
        revealNotice,
        setRevealNotice,
      }}
    >
      {children}
      {dialog === 'organization' ? <TaskOrganizationDialog onClose={() => open('')} /> : null}
      {dialog && dialog !== 'organization' ? (
        <TaskManagementDialog key={dialog} kind={dialog} onClose={() => open('')} />
      ) : null}
    </Context.Provider>
  );
}
export function TaskHeaderTools() {
  const header = useConversationHeader();
  const management = useTaskManagement();
  const session = useTaskSession();
  if (!management || !session?.ref.sessionId) {
    return null;
  }
  const current = session.sessions.find((one) => one.sessionId === session.ref.sessionId);
  return header.menuTarget
    ? createPortal(
        <TaskActions inline sessionId={session.ref.sessionId} title={current?.title} />,
        header.menuTarget,
      )
    : null;
}
export function TaskComposerTools() {
  return <HistoryResendStatus />;
}
