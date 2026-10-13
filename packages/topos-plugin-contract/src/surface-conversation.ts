export interface CreateConversationInput {
  readonly summon?: { readonly provider: string; readonly id: string };
  readonly prompt: string;
}

function nonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function exactKeys(value: Readonly<Record<string, unknown>>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => actual.includes(key));
}

export function createConversationInputOf(
  input: Readonly<Record<string, unknown>>,
): CreateConversationInput | null {
  if (typeof input.prompt !== 'string') {
    return null;
  }
  if (input.summon === undefined) {
    return exactKeys(input, ['prompt']) ? { prompt: input.prompt } : null;
  }
  if (
    !exactKeys(input, ['summon', 'prompt']) ||
    typeof input.summon !== 'object' ||
    input.summon === null ||
    Array.isArray(input.summon)
  ) {
    return null;
  }
  const summon = input.summon as Readonly<Record<string, unknown>>;
  return exactKeys(summon, ['provider', 'id']) &&
    nonEmptyText(summon.provider) &&
    nonEmptyText(summon.id)
    ? { summon: { provider: summon.provider, id: summon.id }, prompt: input.prompt }
    : null;
}
