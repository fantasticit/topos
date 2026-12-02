export type PageNavigationRequest =
  | {
      readonly capability: 'navigation.history';
      readonly input: { readonly direction: 'back' | 'forward' };
    }
  | {
      readonly capability: 'navigation.location';
      readonly input: { readonly value?: string | null };
    };

function exactKeys(input: Readonly<Record<string, unknown>>, keys: readonly string[]) {
  return (
    Object.keys(input).length === keys.length && keys.every((key) => Object.hasOwn(input, key))
  );
}

export function parsePageNavigationRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): PageNavigationRequest | null {
  if (capability === 'navigation.history') {
    return exactKeys(input, ['direction']) &&
      (input.direction === 'back' || input.direction === 'forward')
      ? { capability, input: { direction: input.direction } }
      : null;
  }
  if (capability === 'navigation.location') {
    const value = input.value;
    return exactKeys(input, value === undefined ? [] : ['value']) &&
      (value === undefined ||
        value === null ||
        (typeof value === 'string' && value.length <= 16384))
      ? { capability, input: value === undefined ? {} : { value } }
      : null;
  }
  return null;
}
