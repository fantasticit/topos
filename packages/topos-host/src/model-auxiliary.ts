import { isModelCompatible, MAIN_MODEL_REQUIREMENTS } from '@topos/core';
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
    purposes: [
      {
        key: 'title-generation',
        title: '任务标题',
        ownerKind: 'host',
        requirements: MAIN_MODEL_REQUIREMENTS,
        availability: 'unprovided',
        selection: null,
        canFollowMain: false,
        canConfigure: false,
        enabled: false,
        reason: 'title-generation-provider-unavailable',
      },
      ...purposes,
    ],
  };
}

export async function setAuxiliaryModel(host: ToposHost, params: Record<string, unknown>) {
  if (params.key === 'title-generation') {
    return modelError('MODEL_AUXILIARY_UNPROVIDED', '任务标题生成功能尚不可用，请使用任务重命名。');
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
