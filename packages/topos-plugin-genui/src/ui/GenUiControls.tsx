import { useId } from 'react';
import type { GenUiNode, GenUiValue } from '../types.js';
import type { GenUiRuntime } from './ui-state.js';

type InputNode = Extract<GenUiNode, { id: string }>;

export function GenUiControl({ node, runtime }: { node: InputNode; runtime: GenUiRuntime }) {
  const id = useId();
  const value = runtime.state.values[node.id];
  const update = (next: GenUiValue) => runtime.update(node.id, next);
  const disabled = runtime.disabled || runtime.state.status === 'pending';
  const shared = { id, disabled };
  if (node.type === 'checkbox' || node.type === 'switch') {
    return (
      <label className="genui-check" htmlFor={id}>
        <input
          {...shared}
          type="checkbox"
          role={node.type === 'switch' ? 'switch' : undefined}
          checked={Boolean(value)}
          onChange={(event) => update(event.target.checked)}
        />
        {node.label}
      </label>
    );
  }
  let control;
  if (node.type === 'textarea') {
    control = (
      <textarea
        {...shared}
        rows={3}
        maxLength={4_096}
        value={String(value)}
        placeholder={node.placeholder}
        onChange={(event) => update(event.target.value)}
      />
    );
  } else if (node.type === 'select') {
    control = (
      <select {...shared} value={String(value)} onChange={(event) => update(event.target.value)}>
        {node.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  } else if (node.type === 'slider') {
    control = (
      <>
        <input
          {...shared}
          type="range"
          min={node.min}
          max={node.max}
          step={node.step ?? 1}
          value={Number(value)}
          onChange={(event) => update(Number(event.target.value))}
        />
        <output htmlFor={id}>{value}</output>
      </>
    );
  } else if (node.type === 'input') {
    control = (
      <input
        {...shared}
        type="text"
        maxLength={4_096}
        autoComplete="off"
        value={String(value)}
        placeholder={node.placeholder}
        onChange={(event) => update(event.target.value)}
      />
    );
  } else {
    return null;
  }
  return (
    <label className="genui-field" htmlFor={id}>
      <span>{node.label}</span>
      {control}
    </label>
  );
}
