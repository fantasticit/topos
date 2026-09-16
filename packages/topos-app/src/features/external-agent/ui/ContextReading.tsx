import { contextReadingOf, type ExternalObservation } from '../model/monitor.js';

export function ContextReading(props: { observation: ExternalObservation | undefined }) {
  const reading = contextReadingOf(props.observation);
  const value = reading.value?.toLocaleString();
  const labels = {
    context: '上下文',
    'latest-input': '最近输入',
    sent: '本轮发送',
    unknown: '上下文未提供',
  };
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
