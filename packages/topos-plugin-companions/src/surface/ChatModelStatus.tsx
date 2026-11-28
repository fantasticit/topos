import { useEffect, useState } from 'react';
import { Select } from 'antd';
import type { Companion, Turn } from '../types.js';
import type { CompanionPort } from './port.js';
import styles from './surface.module.css';

export function ChatModelStatus({
  port,
  companion,
  turn,
}: {
  port: CompanionPort;
  companion: Companion | undefined;
  turn: Turn | undefined;
}) {
  const [models, setModels] = useState<{ value: string; label: string }[]>([]);
  const [selected, setSelected] = useState(companion?.modelProfileId);
  const [revision, setRevision] = useState(companion?.revision);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let current = true;
    void port.models().then(
      (items) => {
        if (current) {
          setModels(items);
        }
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [port]);
  const usage = turn?.usage;
  const total = usage
    ? usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens
    : 0;
  const inputShare =
    total && usage
      ? Math.round(
          ((usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens) / total) * 100,
        )
      : 0;
  return (
    <div className={styles.modelStatus ?? ''}>
      {models.length ? (
        <Select
          size="small"
          aria-label="对话模型"
          value={selected ?? ''}
          options={[{ value: '', label: '工作区默认模型' }, ...models]}
          onChange={(model: string) => {
            if (!companion) {
              return;
            }
            void port
              .write<Companion>('companions.update', {
                id: companion.id,
                expectedRevision: revision,
                name: companion.name,
                modelProfileId: model || null,
              })
              .then(
                (result) => {
                  setRevision(result.revision);
                  setSelected(model || undefined);
                  setNotice('');
                },
                () => setNotice('模型未更改，请重新打开对话后重试。'),
              );
          }}
        />
      ) : (
        <span>模型尚未配置或当前不可用</span>
      )}
      {usage ? (
        <span
          title={`本轮输入 ${usage.inputTokens} · 输出 ${usage.outputTokens} · 缓存 ${usage.cacheReadTokens + usage.cacheWriteTokens}`}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 20 20"
            role="img"
            aria-label={`本轮共 ${total} token，输入占比 ${inputShare}%`}
          >
            <circle
              cx="10"
              cy="10"
              r="8"
              fill="none"
              stroke="currentColor"
              opacity="0.2"
              strokeWidth="2"
            />
            <circle
              cx="10"
              cy="10"
              r="8"
              fill="none"
              stroke="currentColor"
              pathLength="100"
              strokeWidth="2"
              strokeDasharray={`${inputShare} 100`}
            />
          </svg>{' '}
          {total} token
        </span>
      ) : null}
      {notice ? <span role="alert">{notice}</span> : null}
    </div>
  );
}
