import { MAIN_MODEL_REQUIREMENTS, isModelCompatible } from '@topos/core';
import type { ToposHost } from '../host.js';
import { preferenceError } from '../preference-documents.js';
import { readRevisionedValue, saveRevisionedValue, stringList } from '../view-preferences.js';
export type AuxiliaryPurpose = 'title-generation' | 'prompt-recommendation';
export interface AuxiliaryRoute {
  profileIds: string[];
  enabled: boolean;
}
export const AUXILIARY_PURPOSES: readonly AuxiliaryPurpose[] = [
  'title-generation',
  'prompt-recommendation',
];
export function auxiliaryPurpose(raw: unknown): AuxiliaryPurpose {
  if (raw !== 'title-generation' && raw !== 'prompt-recommendation') {
    throw preferenceError('AUXILIARY_PURPOSE_UNAVAILABLE');
  }
  return raw;
}
function decode(raw: unknown): AuxiliaryRoute {
  const v = raw as AuxiliaryRoute;
  if (
    v === null ||
    typeof v !== 'object' ||
    !stringList(v.profileIds, 3) ||
    typeof v.enabled !== 'boolean'
  ) {
    throw preferenceError('INVALID_AUXILIARY_ROUTE');
  }
  return { profileIds: v.profileIds, enabled: v.enabled };
}
const defaults: AuxiliaryRoute = { profileIds: [], enabled: false };
export function readAuxiliaryRoute(host: ToposHost, purpose: AuxiliaryPurpose) {
  return readRevisionedValue(host, `auxiliary-route-${purpose}.json`, defaults, decode);
}
export async function saveAuxiliaryRoute(
  host: ToposHost,
  purpose: AuxiliaryPurpose,
  revision: number,
  value: unknown,
) {
  const route = decode(value);
  for (const profileId of route.profileIds) {
    const { profile } = await host.requireModel(profileId);
    if (
      profile.protocol === 'local-client' ||
      !isModelCompatible(profile, MAIN_MODEL_REQUIREMENTS)
    ) {
      throw preferenceError('AUXILIARY_MODEL_INCOMPATIBLE');
    }
  }
  return saveRevisionedValue(
    host,
    `auxiliary-route-${purpose}.json`,
    revision,
    route,
    defaults,
    decode,
  );
}
export async function listHostAuxiliaryPurposes(host: ToposHost) {
  return Promise.all(
    AUXILIARY_PURPOSES.map(async (key) => {
      const route = await readAuxiliaryRoute(host, key);
      let availability = 'unbound';
      if (route.value.profileIds.length > 0) {
        availability = 'bound';
        try {
          await host.requireModel(route.value.profileIds[0]);
        } catch {
          availability = 'unavailable';
        }
      }
      return {
        key,
        title: key === 'title-generation' ? '任务标题' : '下一步推荐',
        ownerKind: 'host',
        requirements: MAIN_MODEL_REQUIREMENTS,
        availability,
        canConfigure: true,
        canFollowMain: false,
        enabled: route.value.enabled,
        revision: route.revision,
        selection:
          route.value.profileIds[0] === undefined
            ? null
            : { kind: 'profile', profileId: route.value.profileIds[0] },
      };
    }),
  );
}
