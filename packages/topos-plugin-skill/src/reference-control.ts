import { ControlError, requiredString } from '@topos/core/plugin-control';
import { catalogItems, pinSnapshot, publishedResource } from './catalog-source.js';
import { readDocument, listDocuments } from './document-control.js';
import { assertLive, workspaceOf, type LibraryAccess } from './library-storage.js';
import type { DefinitionSkillSource } from './library-types.js';
import { resourceRef } from './resource-ref.js';

const DEFINITION_PROVIDER = '@topos/plugin-team';
export const SKILL_REFERENCE_PROVIDER = '@topos/plugin-skill';

export async function resolveReference(access: LibraryAccess, params: Record<string, unknown>) {
  if (access.context.peerCaller === undefined) {
    throw new ControlError(
      'SKILL_PEER_REQUIRED',
      '此来源解析仅供已声明依赖的能力调用。请通过技能目录操作。',
    );
  }
  const sourceId = requiredString(params, 'sourceId');
  const digest = requiredString(params, 'digest');
  const published = await publishedResource(access, {
    kind: 'catalog',
    sourceId,
    digest,
    entryId: '',
  });
  const resource = published.item.resource;
  const document = await readDocument(access, { resource, path: params.path });
  const listing = await listDocuments(access, { resource });
  return {
    ...document,
    digest: published.item.resource.digest,
    files: listing.files,
    truncated: listing.truncated,
  };
}

export async function handleReference(
  access: LibraryAccess,
  method: string,
  params: Record<string, unknown>,
) {
  const workspaceId = requiredString(params, 'workspaceId');
  await workspaceOf(access, workspaceId);
  const peers = access.context.peers;
  if (peers === undefined) {
    throw new ControlError(
      'SKILL_REFERENCE_UNAVAILABLE',
      '智能体引用能力当前不可用。请检查相关插件后重试；仍可阅读或创建本地副本。',
    );
  }
  const forwarded: Record<string, unknown> = { workspaceId };
  const action = method.slice('skill.reference.'.length);
  if (action !== 'targets') {
    forwarded.definitionId = requiredString(params, 'definitionId');
  }
  if (action === 'add' || action === 'remove') {
    if (!Number.isSafeInteger(params.expectedRevision) || Number(params.expectedRevision) < 0) {
      throw new ControlError('INVALID_PARAMS', '智能体修订无效。请刷新后重新确认。');
    }
    forwarded.expectedRevision = params.expectedRevision;
  }
  if (action === 'remove') {
    forwarded.referenceId = requiredString(params, 'referenceId');
  }
  if (action === 'add') {
    const resource = resourceRef(params.resource);
    if (
      resource.kind !== 'catalog' ||
      !(await catalogItems(access)).some(
        (item) =>
          item.resource.sourceId === resource.sourceId && item.resource.digest === resource.digest,
      )
    ) {
      throw new ControlError(
        'SKILL_RESOURCE_MISSING',
        '所选公开技能不可用。请重新打开来源后重试。',
      );
    }
    const published = await publishedResource(access, resource);
    await pinSnapshot(access, published.item, published.root);
    const document = await readDocument(access, { resource });
    if (typeof document.body !== 'string') {
      throw new ControlError('SKILL_REFERENCE_UNAVAILABLE', '引用正文无法读取。请检查来源后重试。');
    }
    const reference: DefinitionSkillSource = {
      snapshot: { digest: resource.digest, body: document.body },
      providerId: SKILL_REFERENCE_PROVIDER,
      sourceId: resource.sourceId,
      digest: resource.digest,
      version: published.item.version ?? null,
      scope: 'user',
      displayName: published.item.displayName,
    };
    forwarded.reference = reference;
  }
  assertLive(access);
  try {
    return await peers.call(DEFINITION_PROVIDER, `team.references.${action}`, forwarded, {
      signal: access.context.signal,
    });
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === 'PLUGIN_PEER_UNAVAILABLE' || code === 'UNKNOWN_METHOD') {
      throw new ControlError(
        'SKILL_REFERENCE_UNAVAILABLE',
        '智能体引用能力尚未就绪。请检查插件状态或更新应用后重试；仍可阅读和创建本地副本。',
      );
    }
    throw error;
  }
}
