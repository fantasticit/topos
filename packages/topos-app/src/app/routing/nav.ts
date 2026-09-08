export const PRIMARY_NAV = [
  'workspaces',
  'assistants',
  'library',
  'expert-skills',
  'catalog',
] as const;
export type PrimaryNavId = (typeof PRIMARY_NAV)[number];

export const MAIN_ROUTES = [
  'assistants',
  'launchpad',
  'transcript',
  'workspaces',
  'library',
  'expert-skills',
  'connectors',
  'workflows',
] as const;
export type MainRoute = (typeof MAIN_ROUTES)[number] | (string & {});

export const FORBIDDEN_NAV = ['craft', 'plan', 'ask'] as const;

export const SESSION_LIST_LIMIT = 8;

export function isPrimaryNav(value: string): value is PrimaryNavId {
  return (PRIMARY_NAV as readonly string[]).includes(value);
}

export function isForbiddenNav(value: string): boolean {
  return (FORBIDDEN_NAV as readonly string[]).includes(value.toLowerCase());
}

export function routeForNav(id: PrimaryNavId): MainRoute {
  if (id === 'assistants') {
    return 'assistants';
  }
  if (id === 'workspaces') {
    return 'workspaces';
  }
  if (id === 'catalog') {
    return 'connectors';
  }
  if (id === 'expert-skills') {
    return 'expert-skills';
  }
  return 'library';
}
