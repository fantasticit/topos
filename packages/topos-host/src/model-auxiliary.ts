import {
  listHostAuxiliaryPurposes,
  AUXILIARY_PURPOSES,
  auxiliaryPurpose,
  readAuxiliaryRoute,
  saveAuxiliaryRoute,
} from './auxiliary/routes.js';
import { isModelCompatible } from '@topos/core';
import type { ToposHost } from './host.js';
import { readModelDoc } from './model-doc.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';
import { modelSlotsOfManifest } from './plugin-model-slots.js';
import { setPluginModel } from './plugin-enablement-rpc.js';
import { modelError, text } from './model-management-values.js';

/** 用途来自其真实所有者；缺少标题生成提供方时保留手动重命名路径。 */
export async function listAuxiliaryModels(host: ToposHost) {
  const doc = await readModelDoc(host.process.docs);
  const purposes = pluginCatalogOf(host).flatMap(({ manifest }) =>
    modelSlotsOfManifest(manifest).map((slot) => {
      const profileId = doc.bindings[slot.key];
      const profile = doc.profiles.find((one) => one.id === profileId);
      const channel = doc.channels.find((one) => one.id === profile?.channelId);
      let availability = profileId === undefined ? 'unbound' : 'unavailable';
      if (profile !== undefined && channel !== undefined) {
        const compatible =
          isModelCompatible(profile, slot.requirements) && channel.protocol !== 'local-client';
        const credential = channel.auth === 'none' || Boolean(doc.channelSecrets[channel.id]);
        availability = credential ? 'bound' : 'unavailable';
        if (!compatible) {
          availability = 'incompatible';
        }
      }
      return {
        key: slot.key,
        title: slot.label,
        ownerKind: 'contribution',
        ownerId: manifest.id,
        requirements: slot.requirements,
        availability,
        selection: profileId === undefined ? null : { kind: 'profile', profileId },
        canFollowMain: false,
        canConfigure: true,
        configurationTarget: { kind: 'contribution', ownerId: manifest.id, key: slot.key },
      };
    }),
  );
  return {
    purposes: [...(await listHostAuxiliaryPurposes(host)), ...purposes],
  };
}

export async function setAuxiliaryModel(host: ToposHost, params: Record<string, unknown>) {
  if (AUXILIARY_PURPOSES.includes(params.key as never)) {
    const purpose = auxiliaryPurpose(params.key);
    const current = await readAuxiliaryRoute(host, purpose);
    await saveAuxiliaryRoute(
      host,
      purpose,
      (params.expectedRevision ?? current.revision) as number,
      {
        profileIds: params.profileId === undefined ? [] : [text(params.profileId)],
        enabled: params.enabled !== false,
      },
    );
    return listAuxiliaryModels(host);
  }
  if (Object.keys(params).some((key) => !['pluginId', 'key', 'profileId'].includes(key))) {
    return modelError('INVALID_PARAMS', '辅助模型选择参数无效，请重新选择。');
  }
  if (params.profileId !== undefined) {
    text(params.profileId);
  }
  // 绑定仍由既有 owner 校验入口负责，不能把缺绑定解释为跟随主模型。
  await setPluginModel(host, params);
  return listAuxiliaryModels(host);
}
