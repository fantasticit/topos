import { contextReadingOf, type ExternalObservation } from '../model/monitor.js';
import styles from './monitor.module.css';

export function ContextReading(props: {
  observation: ExternalObservation | undefined;
  compact?: boolean;
}) {
  const reading = contextReadingOf(props.observation);
  const value = reading.value?.toLocaleString();
  const labels = {
    context: '上下文',
    'latest-input': '最近输入',
    sent: '本轮发送',
    unknown: '上下文未提供',
  };
  if (props.compact) {
    const amount =
      reading.value === undefined
        ? undefined
        : new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(
            reading.value,
          );
    return (
      <span
        className={styles.contextReading}
        title={
          value === undefined
            ? undefined
            : `${labels[reading.kind]} ${value}${reading.kind === 'sent' ? ' 字节' : ' tokens'}`
        }
      >
        <span>{labels[reading.kind]}</span>
        {amount === undefined ? null : (
          <strong>
            {reading.estimated ? '约 ' : ''}
            {amount}
            {reading.kind === 'sent' ? ' 字节' : ' tokens'}
            {reading.percent === undefined ? '' : ` · ${reading.percent}%`}
          </strong>
        )}
      </span>
    );
  }
  return (
    <span title={reading.at ? `采样时间：${new Date(reading.at).toLocaleString()}` : undefined}>
      {labels[reading.kind]}
      {value === undefined
        ? ''
        : ` ${reading.estimated ? '约 ' : ''}${value}${reading.kind === 'sent' ? ' 字节' : ' tokens'}`}
      {reading.percent === undefined ? '' : ` · ${reading.percent}%`}
    </span>
  );
}
