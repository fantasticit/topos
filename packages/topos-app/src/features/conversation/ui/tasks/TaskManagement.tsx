import {
  TaskManagementContext as Context,
  useTaskManagement,
  type ViewPreferences,
  type NavigationPreferences,
} from './task-management-context.js';
import type { TaskViewFact } from '../../model/task-view.js';
import { t } from '@/shared/i18n/locale.js';
import type { TaskRef, MessageAnchor } from '../../model/history-actions.js';
import { HistoryResendStatus } from '../transcript/HistoryEditor.js';
import { useState, type ReactNode } from 'react';
import { Button, Dropdown } from 'antd';
import { Ellipsis } from '@topos/ui/icons.js';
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
  );
  const navigation = useTaskResource<{ revision: number; value: NavigationPreferences }>(
    'navigation.preferences.get',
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
  const management = useTaskManagement();
  const session = useTaskSession();
  if (!management || !session?.ref.sessionId) {
    return null;
  }
  return (
    <Dropdown
      trigger={['click']}
      menu={{
        items: [
          { key: 'branches', label: t('任务分支') },
          { key: 'organization', label: t('视图与标签') },
          { key: 'controls', label: t('通知与任务控制') },
          { key: 'recovery', label: t('恢复中断任务') },
          { key: 'search', label: t('搜索任务正文') },
        ],
        onClick: ({ key }) => management.open(key),
      }}
    >
      <Button type="text" aria-label="更多任务操作" icon={<Ellipsis size={18} />} />
    </Dropdown>
  );
}
export function TaskComposerTools() {
  return <HistoryResendStatus />;
}
