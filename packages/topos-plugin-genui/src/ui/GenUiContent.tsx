import type { GenUiNode } from '../types.js';

export function GenUiContent({ node }: { node: GenUiNode }) {
  switch (node.type) {
    case 'text': {
      if (node.size === 'h1') {
        return <h1>{node.content}</h1>;
      }
      if (node.size === 'h2') {
        return <h2>{node.content}</h2>;
      }
      if (node.size === 'h3') {
        return <h3>{node.content}</h3>;
      }
      return <p className={`genui-text-${node.size ?? 'body'}`}>{node.content}</p>;
    }
    case 'badge':
      return <span className="genui-badge">{node.label}</span>;
    case 'stat':
      return (
        <dl className="genui-stat">
          <dt>{node.label}</dt>
          <dd>
            {String(node.value)}
            {node.delta && <small>{node.delta}</small>}
          </dd>
        </dl>
      );
    case 'progress':
      return (
        <label className="genui-field">
          {node.label}
          <progress max={100} value={node.value} aria-label={node.label} />
          <output>{node.value}%</output>
        </label>
      );
    case 'divider':
      return <hr />;
    case 'code':
      return (
        <pre tabIndex={0} aria-label={node.lang ?? '代码'}>
          <code>{node.code}</code>
        </pre>
      );
    default:
      return null;
  }
}
