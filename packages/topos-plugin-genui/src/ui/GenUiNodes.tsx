import type { CSSProperties } from 'react';
import type { GenUiNode } from '../types.js';
import type { GenUiRuntime } from './ui-state.js';
import { GenUiControl } from './GenUiControls.js';
import { GenUiQuiz } from './GenUiQuiz.js';
import { GenUiTable } from './GenUiTable.js';
import { GenUiTabs } from './GenUiTabs.js';
import { GenUiContent } from './GenUiContent.js';
import { GenUiChart } from './GenUiChart.js';

export function GenUiNodes({
  nodes,
  runtime,
  path = 'root',
}: {
  nodes: readonly GenUiNode[];
  runtime: GenUiRuntime;
  path?: string;
}) {
  return (
    <>
      {nodes.map((node, index) => (
        <GenUiNodeView key={index} node={node} runtime={runtime} path={`${path}.${index}`} />
      ))}
    </>
  );
}

function GenUiNodeView({
  node,
  runtime,
  path,
}: {
  node: GenUiNode;
  runtime: GenUiRuntime;
  path: string;
}) {
  if ('id' in node) {
    return <GenUiControl node={node} runtime={runtime} />;
  }
  if (node.type === 'quiz') {
    return <GenUiQuiz node={node} runtime={runtime} path={path} />;
  }
  if (node.type === 'table') {
    return <GenUiTable node={node} runtime={runtime} path={path} />;
  }
  if (node.type === 'tabs') {
    return <GenUiTabs node={node} runtime={runtime} path={path} />;
  }
  if (node.type === 'chart') {
    return <GenUiChart node={node} />;
  }
  if (node.type === 'button') {
    const action = node.action;
    return (
      <button
        type="button"
        data-genui-action={action}
        disabled={
          runtime.disabled || !runtime.canSubmit || !action || runtime.state.status === 'pending'
        }
        onClick={() => {
          if (action) {
            void runtime.submit(action);
          }
        }}
      >
        {node.label}
      </button>
    );
  }
  if ('items' in node) {
    const items = <GenUiNodes nodes={node.items} runtime={runtime} path={path} />;
    if (node.type === 'accordion') {
      return (
        <details>
          <summary>{node.title}</summary>
          <div className="genui-col">{items}</div>
        </details>
      );
    }
    const style = { gap: node.gap, '--genui-cols': node.cols ?? 2 } as CSSProperties;
    return (
      <div className={`genui-${node.type}`} style={style}>
        {node.title && <h4>{node.title}</h4>}
        {items}
      </div>
    );
  }
  return <GenUiContent node={node} />;
}
