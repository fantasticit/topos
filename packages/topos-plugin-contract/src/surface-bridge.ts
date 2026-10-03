export const SURFACE_PLATFORM_CAPABILITIES = [
  'workspace.current',
  'workspace.list',
  'workspace.select',
  'composer.insertText',
  'catalog.read',
  'preference.read',
  'preference.write',
  'navigation.targets',
  'navigation.open',
  'conversation.current',
  'conversation.open',
  'conversation.replay',
  'input-request.current',
  'input-request.answer',
  'external.open',
  'appearance.tokens',
  'appearance.installThemePack',
  'appearance.applyTheme',
  'appearance.previewThemePack',
  'appearance.clearPreview',
  'control.call',
] as const;

export type SurfacePlatformCapability = (typeof SURFACE_PLATFORM_CAPABILITIES)[number];

export type SurfaceInputRequestAction =
  | { readonly kind: 'choice'; readonly choiceId: string; readonly value: string }
  | { readonly kind: 'choices'; readonly choiceIds: readonly string[]; readonly value: string }
  | { readonly kind: 'text'; readonly value: string }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'unavailable' };

export type SurfacePlatformRequest =
  | { readonly capability: 'workspace.current'; readonly input: Readonly<Record<never, never>> }
  | { readonly capability: 'workspace.list'; readonly input: Readonly<Record<never, never>> }
  | { readonly capability: 'workspace.select'; readonly input: { readonly workspaceId: string } }
  | { readonly capability: 'composer.insertText'; readonly input: { readonly text: string } }
  | {
      readonly capability: 'catalog.read';
      readonly input:
        | { readonly kind: 'models' | 'assets' | 'summons' }
        | { readonly kind: 'plugin'; readonly id: string };
    }
  | { readonly capability: 'preference.read'; readonly input: { readonly key: 'keepAwake' } }
  | {
      readonly capability: 'preference.write';
      readonly input: { readonly key: 'keepAwake'; readonly value: boolean };
    }
  | { readonly capability: 'navigation.targets'; readonly input: Readonly<Record<never, never>> }
  | { readonly capability: 'navigation.open'; readonly input: { readonly handle: string } }
  | { readonly capability: 'conversation.current'; readonly input: Readonly<Record<never, never>> }
  | {
      readonly capability: 'conversation.open';
      readonly input: { readonly workspaceId: string; readonly sessionId: string };
    }
  | { readonly capability: 'conversation.replay'; readonly input: Readonly<Record<never, never>> }
  | { readonly capability: 'input-request.current'; readonly input: Readonly<Record<never, never>> }
  | {
      readonly capability: 'input-request.answer';
      readonly input: { readonly action: SurfaceInputRequestAction };
    }
  | { readonly capability: 'external.open'; readonly input: { readonly url: string } }
  | { readonly capability: 'appearance.tokens'; readonly input: Readonly<Record<never, never>> }
  | {
      readonly capability: 'appearance.installThemePack';
      readonly input: { readonly pack: Readonly<Record<string, unknown>> };
    }
  | {
      readonly capability: 'appearance.applyTheme';
      readonly input: { readonly appearance: Readonly<Record<string, unknown>> };
    }
  | {
      readonly capability: 'appearance.previewThemePack';
      readonly input: { readonly pack: Readonly<Record<string, unknown>> };
    }
  | {
      readonly capability: 'appearance.clearPreview';
      readonly input: Readonly<Record<never, never>>;
    }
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

function parseWorkspaceRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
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
  return null;
}

function parseCatalogRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  if (capability === 'catalog.read') {
    const localKinds = ['models', 'assets', 'summons'] as const;
    if (
      exactKeys(input, ['kind']) &&
      typeof input.kind === 'string' &&
      (localKinds as readonly string[]).includes(input.kind)
    ) {
      return {
        capability,
        input: { kind: input.kind as (typeof localKinds)[number] },
      };
    }
    return exactKeys(input, ['kind', 'id']) && input.kind === 'plugin' && nonEmptyText(input.id)
      ? { capability, input: { kind: 'plugin', id: input.id } }
      : null;
  }
  if (capability === 'preference.read') {
    return exactKeys(input, ['key']) && input.key === 'keepAwake'
      ? { capability, input: { key: 'keepAwake' } }
      : null;
  }
  if (capability === 'preference.write') {
    return exactKeys(input, ['key', 'value']) &&
      input.key === 'keepAwake' &&
      typeof input.value === 'boolean'
      ? { capability, input: { key: 'keepAwake', value: input.value } }
      : null;
  }
  return null;
}

function parseNavigationRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  if (capability === 'navigation.targets') {
    return exactKeys(input, []) ? { capability, input: {} } : null;
  }
  if (capability === 'navigation.open') {
    return exactKeys(input, ['handle']) && nonEmptyText(input.handle)
      ? { capability, input: { handle: input.handle } }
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

function parseConversationRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  if (capability === 'conversation.current' || capability === 'conversation.replay') {
    return exactKeys(input, []) ? { capability, input: {} } : null;
  }
  if (capability === 'conversation.open') {
    return exactKeys(input, ['workspaceId', 'sessionId']) &&
      nonEmptyText(input.workspaceId) &&
      nonEmptyText(input.sessionId)
      ? {
          capability,
          input: { workspaceId: input.workspaceId, sessionId: input.sessionId },
        }
      : null;
  }
  return null;
}

function inputRequestActionOf(value: unknown): SurfaceInputRequestAction | null {
  const action = recordOf(value);
  if (action === null || typeof action.kind !== 'string') {
    return null;
  }
  if (action.kind === 'cancel' || action.kind === 'unavailable') {
    return exactKeys(action, ['kind']) ? { kind: action.kind } : null;
  }
  if (action.kind === 'text') {
    return exactKeys(action, ['kind', 'value']) && nonEmptyText(action.value)
      ? { kind: 'text', value: action.value }
      : null;
  }
  if (action.kind === 'choice') {
    return exactKeys(action, ['kind', 'choiceId', 'value']) &&
      nonEmptyText(action.choiceId) &&
      nonEmptyText(action.value)
      ? { kind: 'choice', choiceId: action.choiceId, value: action.value }
      : null;
  }
  if (action.kind !== 'choices' || !exactKeys(action, ['kind', 'choiceIds', 'value'])) {
    return null;
  }
  const choiceIds = action.choiceIds;
  return Array.isArray(choiceIds) &&
    choiceIds.length > 0 &&
    choiceIds.every(nonEmptyText) &&
    nonEmptyText(action.value)
    ? { kind: 'choices', choiceIds, value: action.value }
    : null;
}

function parseInputRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  if (capability === 'input-request.current') {
    return exactKeys(input, []) ? { capability, input: {} } : null;
  }
  if (capability !== 'input-request.answer' || !exactKeys(input, ['action'])) {
    return null;
  }
  const action = inputRequestActionOf(input.action);
  return action === null ? null : { capability, input: { action } };
}

function parseExternalRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  return capability === 'external.open' && exactKeys(input, ['url']) && nonEmptyText(input.url)
    ? { capability, input: { url: input.url } }
    : null;
}

function parseAppearanceRequest(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): SurfacePlatformRequest | null {
  if (capability === 'appearance.tokens') {
    return exactKeys(input, []) ? { capability, input: {} } : null;
  }
  if (capability === 'appearance.installThemePack') {
    const pack = recordOf(input.pack);
    return exactKeys(input, ['pack']) && pack !== null ? { capability, input: { pack } } : null;
  }
  if (capability === 'appearance.applyTheme') {
    const appearance = recordOf(input.appearance);
    return exactKeys(input, ['appearance']) && appearance !== null
      ? { capability, input: { appearance } }
      : null;
  }
  if (capability === 'appearance.previewThemePack') {
    const pack = recordOf(input.pack);
    return exactKeys(input, ['pack']) && pack !== null ? { capability, input: { pack } } : null;
  }
  if (capability === 'appearance.clearPreview') {
    return exactKeys(input, []) ? { capability, input: {} } : null;
  }
  return null;
}

export function parseSurfacePlatformRequest(
  capability: string,
  value: unknown,
): SurfacePlatformRequest | null {
  const input = recordOf(value);
  if (input === null) {
    return null;
  }
  return (
    parseWorkspaceRequest(capability, input) ??
    parseCatalogRequest(capability, input) ??
    parseNavigationRequest(capability, input) ??
    parseConversationRequest(capability, input) ??
    parseInputRequest(capability, input) ??
    parseExternalRequest(capability, input) ??
    parseAppearanceRequest(capability, input)
  );
}
