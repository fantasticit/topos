export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

export function button(text: string, run: () => void, disabled = false): HTMLButtonElement {
  const node = element('button', text);
  node.type = 'button';
  node.disabled = disabled;
  node.addEventListener('click', run);
  return node;
}

export function select(
  label: string,
  values: readonly { value: string; label: string; disabled?: boolean }[],
  selected: string,
  onChange: (value: string) => void,
): HTMLLabelElement {
  const field = element('label', label);
  const input = element('select');
  for (const value of values) {
    const option = element('option', value.label);
    option.value = value.value;
    option.disabled = value.disabled === true;
    input.append(option);
  }
  input.value = selected;
  input.addEventListener('change', () => onChange(input.value));
  field.append(input);
  return field;
}

export function message(text: string, role: 'status' | 'alert'): HTMLParagraphElement {
  const node = element('p', text);
  node.setAttribute('role', role);
  return node;
}
