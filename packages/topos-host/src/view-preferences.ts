import type { ToposHost } from './host.js';
import {
  exclusivePreference,
  preferenceDocuments,
  preferenceError,
  readPreference,
} from './preference-documents.js';
export interface ViewPreferences {
  style: 'list' | 'card';
  sortBy: 'activity' | 'created';
  groupBy: 'workspace' | 'date' | 'state' | 'none';
  fields: string[];
  filters: { tagIds: string[] };
}
export interface SavedValue<T> {
  revision: number;
  value: T;
}
export function stringList(raw: unknown, max: number): raw is string[] {
  return (
    Array.isArray(raw) &&
    raw.length <= max &&
    new Set(raw).size === raw.length &&
    raw.every((s) => typeof s === 'string' && s.length > 0 && s.length <= 200)
  );
}
function decodeView(raw: unknown): ViewPreferences {
  const v = raw as ViewPreferences;
  if (
    v === null ||
    typeof v !== 'object' ||
    !['list', 'card'].includes(v.style) ||
    !['activity', 'created'].includes(v.sortBy) ||
    !['workspace', 'date', 'state', 'none'].includes(v.groupBy) ||
    !stringList(v.fields, 5) ||
    !v.fields.every((f) => ['time', 'workspace', 'model', 'state'].includes(f)) ||
    v.filters === null ||
    typeof v.filters !== 'object' ||
    !stringList(v.filters.tagIds, 32)
  ) {
    throw preferenceError('INVALID_VIEW');
  }
  return {
    style: v.style,
    sortBy: v.sortBy,
    groupBy: v.groupBy,
    fields: v.fields,
    filters: { tagIds: v.filters.tagIds },
  };
}
export async function readRevisionedValue<T>(
  host: ToposHost,
  key: string,
  fallback: T,
  decode: (v: unknown) => T,
): Promise<SavedValue<T>> {
  return (
    (await readPreference(preferenceDocuments(host), key, (raw) => {
      const v = raw as SavedValue<unknown>;
      if (
        v === null ||
        typeof v !== 'object' ||
        !Number.isSafeInteger(v.revision) ||
        v.revision < 1
      ) {
        throw preferenceError();
      }
      return { revision: v.revision, value: decode(v.value) };
    })) ?? { revision: 0, value: fallback }
  );
}
export async function saveRevisionedValue<T>(
  host: ToposHost,
  key: string,
  expectedRevision: number,
  value: unknown,
  fallback: T,
  decode: (v: unknown) => T,
) {
  const parsed = decode(value);
  const docs = preferenceDocuments(host);
  return exclusivePreference(docs, key, async () => {
    const current = await readRevisionedValue(host, key, fallback, decode);
    if (current.revision !== expectedRevision) {
      throw preferenceError('PREFERENCE_CONFLICT');
    }
    const next = { revision: current.revision + 1, value: parsed };
    await docs.write(key, JSON.stringify(next));
    host.emitCatalog('sessions');
    return next;
  });
}
const fallback: ViewPreferences = {
  style: 'list',
  sortBy: 'activity',
  groupBy: 'workspace',
  fields: ['time'],
  filters: { tagIds: [] },
};
function viewKey(mode: unknown) {
  if (mode !== 'list' && mode !== 'inbox') {
    throw preferenceError('INVALID_VIEW_MODE');
  }
  return `task-view-${mode}.json`;
}
export function readViewPreferences(host: ToposHost, mode: unknown) {
  return readRevisionedValue(
    host,
    viewKey(mode),
    mode === 'inbox' ? { ...fallback, groupBy: 'state' } : fallback,
    decodeView,
  );
}
export function saveViewPreferences(
  host: ToposHost,
  mode: unknown,
  revision: number,
  value: unknown,
) {
  const parsed = decodeView(value);
  if (mode === 'inbox' && (parsed.groupBy !== 'state' || parsed.sortBy !== 'activity')) {
    throw preferenceError('INVALID_VIEW');
  }
  return saveRevisionedValue(host, viewKey(mode), revision, parsed, fallback, decodeView);
}
interface NavigationValue {
  orderedContributionRefs: string[];
  hiddenContributionRefs: string[];
}
const defaultNavigation: NavigationValue = {
  orderedContributionRefs: [],
  hiddenContributionRefs: [],
};
function decodeNavigation(raw: unknown): NavigationValue {
  const v = raw as NavigationValue;
  if (
    v === null ||
    typeof v !== 'object' ||
    !stringList(v.orderedContributionRefs, 256) ||
    !stringList(v.hiddenContributionRefs, 256)
  ) {
    throw preferenceError('INVALID_NAVIGATION');
  }
  return {
    orderedContributionRefs: v.orderedContributionRefs,
    hiddenContributionRefs: v.hiddenContributionRefs,
  };
}
export const readNavigationPreferences = (host: ToposHost) =>
  readRevisionedValue(host, 'navigation.json', defaultNavigation, decodeNavigation);
export const saveNavigationPreferences = (host: ToposHost, revision: number, value: unknown) =>
  saveRevisionedValue(
    host,
    'navigation.json',
    revision,
    value,
    defaultNavigation,
    decodeNavigation,
  );
