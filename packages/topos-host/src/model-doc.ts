import type { DocStore } from '@topos/core';

import { HostError } from './errors.js';
import type { ListedModelProfile, ModelDoc, ModelProfile } from './types.js';

const EMPTY: ModelDoc = { currentId: null, profiles: [], secrets: {} };

export function modelDocKey(userDir: string): string {
  return `${userDir}/models.json`;
}

export async function readModelDoc(docs: DocStore, userDir: string): Promise<ModelDoc> {
  const raw = await docs.read(modelDocKey(userDir));
  if (raw === null) {
    return EMPTY;
  }
  return JSON.parse(raw) as ModelDoc;
}

export async function writeModelDoc(docs: DocStore, userDir: string, doc: ModelDoc): Promise<void> {
  await docs.write(modelDocKey(userDir), JSON.stringify(doc));
}

export function listProfiles(doc: ModelDoc): readonly ListedModelProfile[] {
  return doc.profiles.map((profile) => {
    const secret = doc.secrets[profile.id];
    return {
      id: profile.id,
      displayName: profile.displayName,
      baseUrl: profile.baseUrl,
      model: profile.model,
      fillUsage: profile.fillUsage,
      apiKeySet: typeof secret === 'string' && secret.length > 0,
      ...(profile.contextWindow === undefined ? {} : { contextWindow: profile.contextWindow }),
      ...(profile.usageScope === undefined ? {} : { usageScope: profile.usageScope }),
    };
  });
}

export function hasSecret(listed: readonly ListedModelProfile[]): boolean {
  return listed.some((profile) => typeof (profile as { apiKey?: unknown }).apiKey === 'string');
}

export function upsertProfile(
  doc: ModelDoc,
  profile: ModelProfile,
  apiKey: string | undefined,
): ModelDoc {
  const rest = doc.profiles.filter((item) => item.id !== profile.id);
  const secrets = { ...doc.secrets };
  if (apiKey !== undefined) {
    secrets[profile.id] = apiKey;
  }
  return { ...doc, profiles: [...rest, profile], secrets };
}

export function selectProfile(doc: ModelDoc, profileId: string): ModelDoc {
  if (!doc.profiles.some((profile) => profile.id === profileId)) {
    throw new HostError('MODEL_NOT_FOUND', `模型档案 ${profileId} 不存在。`);
  }
  return { ...doc, currentId: profileId };
}

export function currentTransportParts(doc: ModelDoc): {
  profile: ModelProfile;
  apiKey: string;
} {
  if (doc.currentId === null) {
    throw new HostError('MODEL_NOT_CONFIGURED', '没有当前模型档案。', { rpcCode: -32003 });
  }
  const profile = doc.profiles.find((item) => item.id === doc.currentId);
  const apiKey = doc.secrets[doc.currentId];
  if (profile === undefined || apiKey === undefined || apiKey.length === 0) {
    throw new HostError('MODEL_NOT_CONFIGURED', '当前模型档案没有可用密钥。', { rpcCode: -32003 });
  }
  return { profile, apiKey };
}
