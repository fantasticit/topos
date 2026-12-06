import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import styles from '@/features/conversation/ui/transcript/conversation-search.module.css';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import { Input } from '@topos/ui/controls.js';
import { Search as MagnifyingGlass } from '@topos/ui/icons.js';
import { useDeferredValue, useMemo, useState } from 'react';

const NO_MATCHES: readonly GuiRow[] = [];

export function ConversationSearch(props: {
  rows: readonly GuiRow[];
  onClose: () => void;
  /** 带回原消息：转录据行标识找到它所在的轮次并滚过去（`TranscriptPane` 的 `onNavigator`）。 */
  onReveal: (rowId: string) => void;
}) {
  const [query, setQuery] = useState('');
  /*
   * **关键词让一拍，结果按输入记住。** 这个浮层开着时对话页仍在随每一帧重渲，而每一次
   * 都要把全部行转小写再扫一遍；打字时也是每敲一个字扫一遍。`useDeferredValue` 让输入框
   * 先跟手，扫描排在后面。
   */
  const deferred = useDeferredValue(query);
  const needle = useMemo(() => deferred.trim().toLocaleLowerCase(), [deferred]);
  const matches = useMemo(
    () =>
      needle === ''
        ? NO_MATCHES
        : props.rows.filter((row) => searchableText(row).toLocaleLowerCase().includes(needle)),
    [props.rows, needle],
  );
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
        {/* 命中即入口：点一下关掉浮层、回到原消息，全文在转录里读，不在这里再摆一份。 */}
        {matches.map((row) => (
          <button
            type="button"
            key={row.id}
            data-search-result={row.id}
            className={styles.result}
            onClick={() => {
              props.onClose();
              props.onReveal(row.id);
            }}
          >
            {searchableText(row).slice(0, 160)}
          </button>
        ))}
      </div>
    </AppModal>
  );
}

function searchableText(row: GuiRow): string {
  return [row.text, row.preview, row.argsText].filter(Boolean).join('\n');
}
