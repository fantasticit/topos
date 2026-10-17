import type { Member } from './CollaborationPanels.js';
import styles from './collaboration-workspace.module.css';

export function PresenceList(props: {
  readonly cursors: Readonly<Record<string, { offset: number; endOffset: number }>>;
  readonly members: readonly Member[];
  readonly draft: string;
}) {
  if (Object.keys(props.cursors).length === 0) {
    return null;
  }
  return (
    <ul aria-label="其他成员的编辑位置" className={styles.presenceList}>
      {Object.entries(props.cursors).map(([userId, cursor]) => {
        const name = props.members.find((member) => member.userId === userId)?.email ?? '其他成员';
        const line = props.draft.slice(0, cursor.offset).split('\n').length;
        return (
          <li key={userId}>
            {name} · 第 {line} 行
            {cursor.endOffset > cursor.offset
              ? ` · 选中 ${cursor.endOffset - cursor.offset} 个字符`
              : ' · 光标'}
          </li>
        );
      })}
    </ul>
  );
}
