export const PRIMARY_NAV = ['new', 'assistant', 'library', 'catalog'] as const;
export type PrimaryNavId = (typeof PRIMARY_NAV)[number];

export const MAIN_ROUTES = [
  'launchpad',
  'transcript',
  'library',
  'connectors',
  'workflows',
] as const;
export type MainRoute = (typeof MAIN_ROUTES)[number];

export const FORBIDDEN_NAV = ['craft', 'plan', 'ask'] as const;

export const SESSION_LIST_LIMIT = 8;

export function isPrimaryNav(value: string): value is PrimaryNavId {
  return (PRIMARY_NAV as readonly string[]).includes(value);
}

export function isForbiddenNav(value: string): boolean {
  return (FORBIDDEN_NAV as readonly string[]).includes(value.toLowerCase());
}

export function routeForNav(id: PrimaryNavId, currentSessionId?: string | null): MainRoute {
  if (id === 'new') {
    return 'launchpad';
  }
  if (id === 'assistant') {
    return currentSessionId === undefined || currentSessionId === null || currentSessionId === ''
      ? 'launchpad'
      : 'transcript';
  }
  if (id === 'catalog') {
    return 'connectors';
  }
  return 'library';
}
