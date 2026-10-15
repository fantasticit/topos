/**
 * 用量浮层的正文：百分比、分段条、各部分与一句注脚。版式与搬迁之前的 App 组件逐项相同
 * （标题行与关闭钮如今归平台浮层，design §23.11）。
 */
import type { Usage, UsagePartKind, UsageState } from './usage-model.js';
import { usageRatio } from './usage-model.js';

const PART_LABELS: Readonly<Record<UsagePartKind, string>> = {
  system: '系统提示词',
  conversation: '对话消息',
  tools: '工具定义与结果',
  injected: '注入的工作上下文',
};

export function compactTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(tokens < 10_000_000 ? 1 : 0)}M`;
  }
  if (tokens < 1_000) {
    return String(Math.round(tokens));
  }
  return `${(tokens / 1_000).toFixed(tokens < 10_000 ? 1 : 0)}K`;
}

function UsageContent(props: { readonly usage: Usage }) {
  const ratio = usageRatio(props.usage);
  return (
    <div className="panel" data-context-usage-panel="true">
      <div className="summary">
        <b>{(ratio * 100).toFixed(1)}%</b>
        <span>
          估算已使用 {compactTokens(props.usage.estimatedTokens)} /{' '}
          {compactTokens(props.usage.limitTokens)}
        </span>
      </div>
      <div className="bar" aria-label={`上下文已使用 ${(ratio * 100).toFixed(1)}%`}>
        {props.usage.parts.map((part) => (
          <span
            key={part.kind}
            className={part.kind}
            style={{
              width: `${Math.min((part.estimatedTokens / props.usage.limitTokens) * 100, 100)}%`,
            }}
          />
        ))}
      </div>
      <div className="parts">
        {props.usage.parts
          .filter((part) => part.estimatedTokens > 0)
          .map((part) => (
            <div className="part" data-context-usage-part={part.kind} key={part.kind}>
              <span className={`dot ${part.kind}`} />
              <span>{PART_LABELS[part.kind]}</span>
              <small>约 {compactTokens(part.estimatedTokens)}</small>
            </div>
          ))}
      </div>
      <p className="note" data-context-usage-limit={props.usage.limitSource}>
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

export function UsagePanel(props: { readonly state: UsageState }) {
  if (props.state.failed) {
    return (
      <div className="state error" role="alert" data-context-usage-state="failed">
        暂时无法读取上下文用量，请稍后重试。
      </div>
    );
  }
  if (props.state.usage === undefined) {
    return (
      <div className="state" role="status" data-context-usage-state="loading">
        正在计算上下文用量…
      </div>
    );
  }
  return <UsageContent usage={props.state.usage} />;
}
