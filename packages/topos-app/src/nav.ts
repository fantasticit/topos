export const PRIMARY_NAV = ['workspaces', 'catalog'] as const;
export type PrimaryNavId = (typeof PRIMARY_NAV)[number];

export const MAIN_ROUTES = [
  'launchpad',
  'transcript',
  'workspaces',
  'connectors',
  'workflows',
] as const;
export type BuiltinMainRoute = (typeof MAIN_ROUTES)[number];
export type PluginMainRoute = `plugin:${string}:${string}`;
export type MainRoute = BuiltinMainRoute | PluginMainRoute;

export const FORBIDDEN_NAV = ['craft', 'plan', 'ask'] as const;

export const SESSION_LIST_LIMIT = 8;

export function isPrimaryNav(value: string): value is PrimaryNavId {
  return (PRIMARY_NAV as readonly string[]).includes(value);
}

export function isForbiddenNav(value: string): boolean {
  return (FORBIDDEN_NAV as readonly string[]).includes(value.toLowerCase());
}

export function routeForNav(id: PrimaryNavId): MainRoute {
  if (id === 'workspaces') {
    return 'workspaces';
  }
  return 'connectors';
}
