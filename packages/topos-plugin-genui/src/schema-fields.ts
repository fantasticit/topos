export type FieldCheck = (value: unknown) => boolean;

export const text: FieldCheck = (value) => typeof value === 'string' && value.length <= 8_192;
export const label: FieldCheck = (value) =>
  text(value) && String(value).trim().length > 0 && String(value).length <= 256;
export const number: FieldCheck = (value) => typeof value === 'number' && Number.isFinite(value);
export const boolean: FieldCheck = (value) => typeof value === 'boolean';
export const scalar: FieldCheck = (value) => text(value) || number(value) || boolean(value);
export const oneOf =
  (...values: unknown[]): FieldCheck =>
  (value) =>
    values.includes(value);
export const range =
  (min: number, max: number): FieldCheck =>
  (value) =>
    number(value) && Number(value) >= min && Number(value) <= max;
export const array =
  (check: FieldCheck, min = 0, max = 200): FieldCheck =>
  (value) =>
    Array.isArray(value) && value.length >= min && value.length <= max && value.every(check);
export const object =
  (required: Record<string, FieldCheck>, optional: Record<string, FieldCheck> = {}): FieldCheck =>
  (value) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return false;
    }
    const record = value as Record<string, unknown>;
    return (
      Object.keys(record).every(
        (key) => Object.hasOwn(required, key) || Object.hasOwn(optional, key),
      ) &&
      Object.entries(required).every(
        ([key, check]) => Object.hasOwn(record, key) && check(record[key]),
      ) &&
      Object.entries(optional).every(
        ([key, check]) => !Object.hasOwn(record, key) || check(record[key]),
      )
    );
  };

const cell: FieldCheck = (value) => value === null || scalar(value);
const stringOptions = array(label, 1, 50);
const inputText: FieldCheck = (value) => text(value) && String(value).length <= 4_096;
const input = { id: label, label };

export function nodeFields(children: FieldCheck): Record<string, FieldCheck> {
  const nodes = array(children);
  const container = { items: nodes };
  const layout = {
    title: label,
    gap: range(0, 48),
    cols: (value: unknown) => Number.isInteger(value) && range(1, 6)(value),
  };
  const shape = (
    type: string,
    required: Record<string, FieldCheck>,
    optional?: Record<string, FieldCheck>,
  ) => object({ type: oneOf(type), ...required }, optional);
  return {
    row: shape('row', container, layout),
    col: shape('col', container, layout),
    grid: shape('grid', container, layout),
    card: shape('card', container, layout),
    text: shape(
      'text',
      { content: text },
      { size: oneOf('h1', 'h2', 'h3', 'body', 'muted', 'caption') },
    ),
    badge: shape('badge', { label }),
    stat: shape('stat', { label, value: scalar }, { delta: text }),
    progress: shape('progress', { label, value: range(0, 100) }),
    divider: shape('divider', {}),
    table: shape('table', {
      columns: array(label, 1, 20),
      rows: array(array(cell, 0, 20), 0, 200),
    }),
    chart: shape(
      'chart',
      {
        kind: oneOf('bars', 'line', 'donut'),
        data: array(object({ label, value: number }), 1, 100),
      },
      { title: label },
    ),
    input: shape('input', input, { value: inputText, placeholder: text }),
    textarea: shape('textarea', input, { value: inputText, placeholder: text }),
    select: shape('select', { ...input, options: stringOptions }, { value: text }),
    checkbox: shape('checkbox', input, { checked: boolean }),
    switch: shape('switch', input, { checked: boolean }),
    slider: shape(
      'slider',
      { ...input, min: number, max: number },
      { step: number, value: number },
    ),
    button: shape('button', { label }, { action: label }),
    quiz: shape(
      'quiz',
      {
        question: label,
        options: array(object({ label, correct: boolean }, { feedback: text }), 2, 12),
      },
      { explanation: text },
    ),
    tabs: shape('tabs', { tabs: array(object({ label, items: nodes }), 1, 20) }),
    accordion: shape('accordion', { title: label, items: nodes }),
    code: shape('code', { code: text }, { lang: label }),
  };
}
