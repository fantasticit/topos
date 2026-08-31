import { useId } from 'react';
import type { GenUiNode } from '../types.js';
import type { GenUiRuntime } from './ui-state.js';

export function GenUiQuiz({
  node,
  runtime,
  path,
}: {
  node: Extract<GenUiNode, { type: 'quiz' }>;
  runtime: GenUiRuntime;
  path: string;
}) {
  const group = useId();
  const selectionKey = `${path}:selection`;
  const lockedKey = `${path}:locked`;
  const selection = Number(runtime.state.local[selectionKey] ?? -1);
  const locked = Boolean(runtime.state.local[lockedKey]);
  const option = node.options[selection];
  const reset = () => {
    runtime.updateLocal(selectionKey, -1);
    runtime.updateLocal(lockedKey, false);
  };
  return (
    <fieldset className="genui-quiz" disabled={runtime.disabled}>
      <legend>{node.question}</legend>
      {node.options.map((item, index) => (
        <label className="genui-check" key={index}>
          <input
            type="radio"
            name={group}
            checked={selection === index}
            disabled={locked}
            onChange={() => runtime.updateLocal(selectionKey, index)}
          />
          {item.label}
        </label>
      ))}
      <div className="genui-row">
        <button
          type="button"
          disabled={!option || locked}
          onClick={() => runtime.updateLocal(lockedKey, true)}
        >
          检查答案
        </button>
        {locked && (
          <button type="button" onClick={reset}>
            重新作答
          </button>
        )}
      </div>
      {locked && option && (
        <div role="status" data-result={option.correct ? 'correct' : 'incorrect'}>
          <p>{option.correct ? '回答正确' : '回答不正确'}</p>
          {option.feedback && <p>{option.feedback}</p>}
          {node.explanation && <p>{node.explanation}</p>}
        </div>
      )}
    </fieldset>
  );
}
