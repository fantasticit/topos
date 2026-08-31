import { useId, useRef, type KeyboardEvent } from 'react';
import type { GenUiNode } from '../types.js';
import type { GenUiRuntime } from './ui-state.js';
import { GenUiNodes } from './GenUiNodes.js';

export function GenUiTabs({
  node,
  runtime,
  path,
}: {
  node: Extract<GenUiNode, { type: 'tabs' }>;
  runtime: GenUiRuntime;
  path: string;
}) {
  const id = useId();
  const references = useRef<Array<HTMLButtonElement | null>>([]);
  const selected = Number(runtime.state.local[`${path}:tab`] ?? 0);
  const select = (index: number) => runtime.updateLocal(`${path}:tab`, index);
  const keyboard = (event: KeyboardEvent<HTMLButtonElement>) => {
    const last = node.tabs.length - 1;
    const indices: Record<string, number> = {
      ArrowRight: (selected + 1) % node.tabs.length,
      ArrowLeft: (selected + last) % node.tabs.length,
      Home: 0,
      End: last,
    };
    const next = indices[event.key];
    if (next === undefined) {
      return;
    }
    event.preventDefault();
    select(next);
    references.current[next]?.focus();
  };
  return (
    <div className="genui-tabs">
      <div role="tablist" aria-label="内容视图">
        {node.tabs.map((tab, index) => (
          <button
            key={index}
            ref={(element) => {
              references.current[index] = element;
            }}
            id={`${id}-tab-${index}`}
            type="button"
            role="tab"
            aria-selected={selected === index}
            aria-controls={`${id}-panel-${index}`}
            tabIndex={selected === index ? 0 : -1}
            disabled={runtime.disabled}
            onClick={() => select(index)}
            onKeyDown={keyboard}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {node.tabs.map((tab, index) => (
        <div
          key={index}
          id={`${id}-panel-${index}`}
          role="tabpanel"
          aria-labelledby={`${id}-tab-${index}`}
          hidden={selected !== index}
          tabIndex={0}
        >
          <GenUiNodes nodes={tab.items} runtime={runtime} path={`${path}.tab.${index}`} />
        </div>
      ))}
    </div>
  );
}
