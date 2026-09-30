export const SURFACE_PLATFORM_CAPABILITIES = [
  'workspace.current',
  'workspace.list',
  'workspace.select',
  'composer.insertText',
  'control.call',
] as const;

export type SurfacePlatformCapability = (typeof SURFACE_PLATFORM_CAPABILITIES)[number];

export type SurfacePlatformRequest =
  | { readonly capability: 'workspace.current'; readonly input: Readonly<Record<never, never>> }
  | { readonly capability: 'workspace.list'; readonly input: Readonly<Record<never, never>> }
  | { readonly capability: 'workspace.select'; readonly input: { readonly workspaceId: string } }
  | { readonly capability: 'composer.insertText'; readonly input: { readonly text: string } }
  | {
      readonly capability: 'control.call';
      readonly input: {
        readonly method: string;
        readonly params: Readonly<Record<string, unknown>>;
      };
    };

function recordOf(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null;
}

function exactKeys(value: Readonly<Record<string, unknown>>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && actual.every((key) => keys.includes(key));
}

function nonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

export function parseSurfacePlatformRequest(
  capability: string,
  value: unknown,
): SurfacePlatformRequest | null {
  const input = recordOf(value);
  if (input === null) {
    return null;
  }
  if (capability === 'workspace.current' || capability === 'workspace.list') {
    return exactKeys(input, []) ? { capability, input: {} } : null;
  }
  if (capability === 'workspace.select') {
    return exactKeys(input, ['workspaceId']) && nonEmptyText(input.workspaceId)
      ? { capability, input: { workspaceId: input.workspaceId } }
      : null;
  }
  if (capability === 'composer.insertText') {
    return exactKeys(input, ['text']) && nonEmptyText(input.text)
      ? { capability, input: { text: input.text } }
      : null;
  }
  if (capability === 'control.call') {
    const params = recordOf(input.params);
    return exactKeys(input, ['method', 'params']) && nonEmptyText(input.method) && params !== null
      ? { capability, input: { method: input.method, params } }
      : null;
  }
  return null;
}
