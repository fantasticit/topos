import path from 'node:path';
import { type WorkspaceContext } from '@topos/core';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';
import { controlWorkspaceOf } from './control-workspace.js';
import { createNodeAgentProfileSource } from './agent-profile-source.js';
import { createNodeTeamSource, teamsDirOf } from './source.js';
import {
  mutateDefinition,
  parseReference,
  readDefinitionReferences,
  writeDefinitionReferences,
} from './definition-reference-store.js';
import type { DefinitionReferences } from '../definition-reference.js';

export const DEFINITION_REFERENCE_METHODS = [
  'team.references.targets',
  'team.references.read',
  'team.references.add',
  'team.references.remove',
] as const;

async function targetOf(workspace: WorkspaceContext, id: string) {
  const profile = await createNodeAgentProfileSource({
    dir: path.join(workspace.scope.paths.dir, 'agents'),
  }).load(id);
  const shadowed = (
    await createNodeTeamSource({ dir: teamsDirOf(workspace.scope.paths) }).list()
  ).includes(id);
  if (profile === null || shadowed || profile.runtime.kind !== 'topos') {
    throw new ControlError(
      'REFERENCE_TARGET_UNAVAILABLE',
      '该智能体不支持添加引用，请重新选择可编辑的智能体。',
    );
  }
  return profile;
}

async function updateReferences(
  workspace: WorkspaceContext,
  id: string,
  method: string,
  params: Record<string, unknown>,
  signal?: AbortSignal,
  callerId?: string,
) {
  signal?.throwIfAborted();
  await targetOf(workspace, id);
  const document = await readDefinitionReferences(workspace, id);
  const reference =
    method === 'team.references.add'
      ? parseReference(params.reference, workspace.workspaceId, callerId)
      : undefined;
  const referenceId = reference?.referenceId ?? requiredString(params, 'referenceId');
  const existing = document.references.find((one) => one.referenceId === referenceId);
  if (reference === undefined && existing === undefined) {
    return { changed: false, document };
  }
  if (
    reference !== undefined &&
    existing?.digest === reference.digest &&
    existing.version === reference.version &&
    existing.snapshot?.digest === reference.snapshot?.digest &&
    existing.snapshot?.body === reference.snapshot?.body
  ) {
    return { changed: false, document };
  }
  if (
    params.expectedRevision !== document.revision ||
    (reference !== undefined && existing !== undefined)
  ) {
    throw new ControlError('REFERENCE_REVISION_CONFLICT', '引用已更新，请刷新后重新确认。', {
      details: { revision: document.revision },
    });
  }
  const references =
    reference === undefined
      ? document.references.filter((one) => one.referenceId !== referenceId)
      : [...document.references, reference];
  const next: DefinitionReferences = { ...document, revision: document.revision + 1, references };
  signal?.throwIfAborted();
  await writeDefinitionReferences(workspace, next);
  return { changed: true, document: next };
}

export async function handleDefinitionReferenceControl(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const workspace = await controlWorkspaceOf(context, params);
  if (context.userId !== undefined && context.userId !== workspace.userId) {
    throw new ControlError('REFERENCE_SCOPE_MISMATCH', '无法访问其他用户的定义。');
  }
  context.signal?.throwIfAborted();
  if (method === 'team.references.targets') {
    const profiles = await createNodeAgentProfileSource({
      dir: path.join(workspace.scope.paths.dir, 'agents'),
    }).listProfiles();
    const targets = [];
    for (const profile of profiles) {
      if (profile.runtime.kind !== 'topos') {
        continue;
      }
      try {
        await targetOf(workspace, profile.id);
      } catch {
        continue;
      }
      const { revision } = await readDefinitionReferences(workspace, profile.id);
      targets.push({
        definitionId: profile.id,
        displayName: profile.displayName,
        writable: true,
        revision,
      });
    }
    return { targets };
  }
  const id = requiredString(params, 'definitionId');
  if (method === 'team.references.read') {
    await targetOf(workspace, id);
    return readDefinitionReferences(workspace, id);
  }
  if (!['team.references.add', 'team.references.remove'].includes(method)) {
    throw new ControlError('INVALID_PARAMS', '无法识别引用操作。');
  }
  return mutateDefinition(workspace, id, () =>
    updateReferences(workspace, id, method, params, context.signal, context.peerCaller?.id),
  );
}
export const definitionReferenceControl = controlContribution(
  DEFINITION_REFERENCE_METHODS,
  handleDefinitionReferenceControl,
);
