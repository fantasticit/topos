import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import styles from '@/features/conversation/ui/transcript/conversation-search.module.css';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { Input } from 'antd';
import { MagnifyingGlass } from '@phosphor-icons/react';
import { useState } from 'react';

export function ConversationSearch(props: { rows: readonly GuiRow[]; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const needle = query.trim().toLocaleLowerCase();
  const matches =
    needle === ''
      ? []
      : props.rows.filter((row) => searchableText(row).toLocaleLowerCase().includes(needle));
  return (
    <AppModal open centered title="对话内搜索" footer={null} onCancel={props.onClose} width={680}>
      <Input
        autoFocus
        aria-label="搜索当前对话"
        placeholder="搜索消息与活动记录"
        prefix={<MagnifyingGlass size={16} />}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        allowClear
      />
      <p role="status" className={styles.status}>
        {needle === '' ? '输入关键词，查找当前对话中的记录。' : `找到 ${matches.length} 条记录`}
      </p>
      <div className={styles.results}>
        {matches.map((row) => (
          <details key={row.id} data-search-result={row.id} className={styles.result}>
            <summary>{searchableText(row).slice(0, 160)}</summary>
            <div data-selectable>{searchableText(row)}</div>
          </details>
        ))}
      </div>
    </AppModal>
  );
}

function searchableText(row: GuiRow): string {
  return [row.text, row.preview, row.argsText].filter(Boolean).join('\n');
}
