import type { TaskViewFact } from '../../model/task-view.js';
import { t } from '@/shared/i18n/locale.js';
import type { TaskRef, MessageAnchor } from '../../model/history-actions.js';
import { TaskRecommendation } from './TaskRecommendation.js';
import { HistoryResendStatus } from '../transcript/HistoryEditor.js';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { Button, Dropdown, Tooltip } from 'antd';
import { SlidersHorizontal, Tag, GitBranch, CaretDown } from '@phosphor-icons/react';
import { useTaskResource } from './use-task-resource.js';
import { useTaskSession } from './TaskSession.js';
import { TaskManagementDialog } from './TaskManagementDialog.js';
import { TaskOrganizationDialog } from './TaskOrganizationDialog.js';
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
interface Management {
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
const Context = createContext<Management | undefined>(undefined);
export const useTaskManagement = () => useContext(Context);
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
    <>
      <Tooltip title={t('任务分支')}>
        <Button
          type="text"
          icon={<GitBranch />}
          aria-label={t('任务分支')}
          onClick={() => management.open('branches')}
        />
      </Tooltip>
      <Tooltip title={t('视图与标签')}>
        <Button
          type="text"
          icon={<Tag />}
          aria-label={t('任务组织')}
          onClick={() => management.open('organization')}
        />
      </Tooltip>
    </>
  );
}
export function TaskComposerTools() {
  const management = useTaskManagement();
  const session = useTaskSession();
  if (!management || !session?.ref.sessionId) {
    return null;
  }
  return (
    <>
      <HistoryResendStatus />
      <TaskRecommendation />
      <Dropdown
        trigger={['click']}
        menu={{
          items: [
            { key: 'controls', label: t('通知与任务控制') },
            { key: 'recovery', label: t('恢复中断任务') },
            { key: 'search', label: t('搜索任务正文') },
            { key: 'organization', label: t('视图与标签') },
          ],
          onClick: ({ key }) => management.open(key),
        }}
      >
        <Button size="small" type="text" icon={<SlidersHorizontal />}>
          任务控制 <CaretDown size={12} />
        </Button>
      </Dropdown>
    </>
  );
}
