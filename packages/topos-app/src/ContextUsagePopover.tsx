import { Button, Popover, Spin } from 'antd';
import { X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import type { ContextUsage, ContextUsagePartKind } from './context-usage.js';
import styles from './context-usage-popover.module.css';

const PART_LABELS: Readonly<Record<ContextUsagePartKind, string>> = {
  system: '系统提示词',
  conversation: '对话消息',
  tools: '工具定义与结果',
  injected: '注入的工作上下文',
};

function compactTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(tokens < 10_000_000 ? 1 : 0)}M`;
  }
  if (tokens < 1_000) {
    return String(Math.round(tokens));
  }
  return `${(tokens / 1_000).toFixed(tokens < 10_000 ? 1 : 0)}K`;
}

function usageRatio(usage: ContextUsage): number {
  return Math.min(usage.estimatedTokens / usage.limitTokens, 1);
}

function UsageRing(props: { ratio: number }) {
  const progress = Number((props.ratio * 100).toFixed(1));
  return (
    <svg
      className={styles.ring}
      viewBox="0 0 20 20"
      aria-hidden="true"
      data-context-usage-ring="true"
      data-progress={String(progress)}
    >
      <circle className={styles.ringTrack} cx="10" cy="10" r="8" pathLength="100" />
      <circle
        className={styles.ringProgress}
        cx="10"
        cy="10"
        r="8"
        pathLength="100"
        strokeDasharray={`${String(progress)} 100`}
      />
    </svg>
  );
}

function UsageContent(props: { usage: ContextUsage; onClose: () => void }) {
  const ratio = usageRatio(props.usage);
  return (
    <div className={styles.panel} data-context-usage-panel="true">
      <header className={styles.header}>
        <strong>上下文用量</strong>
        <Button
          type="text"
          aria-label="关闭上下文用量"
          icon={<X size={17} />}
          onClick={props.onClose}
        />
      </header>
      <div className={styles.summary}>
        <b>{(ratio * 100).toFixed(1)}%</b>
        <span>
          估算已使用 {compactTokens(props.usage.estimatedTokens)} /{' '}
          {compactTokens(props.usage.limitTokens)}
        </span>
      </div>
      <div className={styles.bar} aria-label={`上下文已使用 ${(ratio * 100).toFixed(1)}%`}>
        {props.usage.parts.map((part) => (
          <span
            key={part.kind}
            className={styles[part.kind]}
            style={{
              width: `${Math.min((part.estimatedTokens / props.usage.limitTokens) * 100, 100)}%`,
            }}
          />
        ))}
      </div>
      <div className={styles.parts}>
        {props.usage.parts
          .filter((part) => part.estimatedTokens > 0)
          .map((part) => (
            <div className={styles.part} data-context-usage-part={part.kind} key={part.kind}>
              <span className={`${styles.dot} ${styles[part.kind]}`} />
              <span>{PART_LABELS[part.kind]}</span>
              <small>约 {compactTokens(part.estimatedTokens)}</small>
            </div>
          ))}
      </div>
      <p className={styles.note}>
        {props.usage.limitSource === 'assumed'
          ? '当前模型未配置上下文窗口，分母采用保守假定值。'
          : '用量按发送给模型的内容估算，可能与端点分词结果略有差异。'}
        {props.usage.unsizedBlobs > 0
          ? ` 另有 ${props.usage.unsizedBlobs} 个附件无法计算完整大小。`
          : ''}
      </p>
    </div>
  );
}

export function ContextUsagePopover(props: {
  readonly load: (() => Promise<ContextUsage>) | undefined;
}) {
  const load = props.load;
  const [open, setOpen] = useState(false);
  const [usage, setUsage] = useState<ContextUsage>();
  const [error, setError] = useState('');
  const requestRef = useRef(0);
  useEffect(() => {
    const request = ++requestRef.current;
    setUsage(undefined);
    setError('');
    if (!open || load === undefined) {
      return;
    }
    void load().then(
      (next) => {
        if (requestRef.current === request) {
          setUsage(next);
        }
      },
      () => {
        if (requestRef.current === request) {
          setError('暂时无法读取上下文用量，请稍后重试。');
        }
      },
    );
    return () => {
      requestRef.current += 1;
    };
  }, [load, open]);
  if (load === undefined) {
    return null;
  }
  let content: ReactNode;
  if (error !== '') {
    content = (
      <div className={styles.error} role="alert">
        {error}
      </div>
    );
  } else if (usage === undefined) {
    content = (
      <div className={styles.loading}>
        <Spin size="small" /> 正在计算上下文用量…
      </div>
    );
  } else {
    content = <UsageContent usage={usage} onClose={() => setOpen(false)} />;
  }
  const ratio = usage === undefined ? 0 : usageRatio(usage);
  const percent = (ratio * 100).toFixed(1);
  return (
    <Popover
      trigger="click"
      placement="topRight"
      open={open}
      onOpenChange={setOpen}
      content={content}
    >
      <Button
        type="text"
        htmlType="button"
        data-context-usage-trigger="true"
        aria-label={usage === undefined ? '查看上下文用量' : `查看上下文用量，已使用 ${percent}%`}
        title="查看上下文用量"
        icon={<UsageRing ratio={ratio} />}
      />
    </Popover>
  );
}
