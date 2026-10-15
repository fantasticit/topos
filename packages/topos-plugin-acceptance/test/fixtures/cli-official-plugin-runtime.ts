import { readFile } from 'node:fs/promises';

import {
  registerExtensionReplayPayload,
  registerModelVisibleEvent,
  type ExtensionReplayPayloadProjector,
  type ModelVisibleProjector,
} from '@topos/core/extension';
import type {
  PluginIdentity,
  PluginRegistrar,
  RegistrationHandle,
  ToposPluginModule,
} from '@topos/plugin-node-api';
import { parseToposPluginManifest, type ToposPluginManifest } from '@topos/plugin-contract';
import {
  createPluginContributionRegistry,
  type PluginContributionRegistry,
} from '@topos/plugin-runtime';

import artifactPlugin from '@test-plugin/artifact';
import automationPlugin from '@test-plugin/automation';
import contextPlugin from '@test-plugin/context';
import memoryPlugin from '@test-plugin/memory';
import skillPlugin from '@test-plugin/skill';
import subagentPlugin from '@test-plugin/subagent';
import teamPlugin from '@test-plugin/team';
import workPlugin from '@test-plugin/work';
import workflowPlugin from '@test-plugin/workflow';

const PLUGINS = Object.freeze({
  artifact: { id: '@topos/plugin-artifact', module: artifactPlugin },
  automation: { id: '@topos/plugin-automation', module: automationPlugin },
  context: { id: '@topos/plugin-context', module: contextPlugin },
  memory: { id: '@topos/plugin-memory', module: memoryPlugin },
  skill: { id: '@topos/plugin-skill', module: skillPlugin },
  subagent: { id: '@topos/plugin-subagent', module: subagentPlugin },
  team: { id: '@topos/plugin-team', module: teamPlugin },
  work: { id: '@topos/plugin-work', module: workPlugin },
  workflow: { id: '@topos/plugin-workflow', module: workflowPlugin },
});

export type OfficialPluginFixtureKey = keyof typeof PLUGINS;

export interface OfficialPluginRuntimeFixture {
  readonly registry: PluginContributionRegistry;
  revoke(): Promise<void>;
}

interface EventContributionDescriptor {
  readonly project: ModelVisibleProjector;
  readonly replayPayload?: ExtensionReplayPayloadProjector | undefined;
}

function eventDescriptorOf(value: unknown): EventContributionDescriptor | undefined {
  if (typeof value === 'function') {
    return { project: value as ModelVisibleProjector };
  }
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const record = value as Readonly<Record<string, unknown>>;
  if (typeof record.project !== 'function') {
    return undefined;
  }
  return {
    project: record.project as ModelVisibleProjector,
    ...(typeof record.replayPayload === 'function'
      ? { replayPayload: record.replayPayload as ExtensionReplayPayloadProjector }
      : {}),
  };
}

function registrarFor(
  registry: PluginContributionRegistry,
  plugin: PluginIdentity,
  manifest: ToposPluginManifest,
  cleanups: Array<() => void | Promise<void>>,
): PluginRegistrar {
  const scope = Object.freeze({ kind: 'process' as const, id: 'cli-test', epoch: 1 });
  return {
    plugin,
    manifest,
    register(kind, id, value, revoke): RegistrationHandle {
      const declaration =
        kind === 'tool' ? manifest.declares.tools.find((tool) => tool.id === id) : undefined;
      const release = registry.register(plugin, kind, id, value, declaration);
      const event = kind === 'event' ? eventDescriptorOf(value) : undefined;
      const releaseProjector = event?.project
        ? registerModelVisibleEvent(id, event.project)
        : undefined;
      const releaseReplay = event?.replayPayload
        ? registerExtensionReplayPayload(id, event.replayPayload)
        : undefined;
      let active = true;
      const close = async (): Promise<void> => {
        if (!active) {
          return;
        }
        active = false;
        await revoke?.();
        releaseReplay?.();
        releaseProjector?.();
        release();
      };
      cleanups.push(close);
      return Object.freeze({
        plugin,
        scope,
        contributionKind: kind,
        contributionId: id,
        revoke: close,
      });
    },
  };
}

/** CLI 官方插件验收组合根：走真实 `activate()`，不借公共入口副作用或静态回退。 */
export async function createOfficialPluginRuntimeFixture(
  keys: readonly OfficialPluginFixtureKey[],
): Promise<OfficialPluginRuntimeFixture> {
  const registry = createPluginContributionRegistry();
  const cleanups: Array<() => void | Promise<void>> = [];
  let generation = 0;
  for (const key of keys) {
    const selected = PLUGINS[key];
    generation += 1;
    const manifest = parseToposPluginManifest(
      await readFile(new URL(`../../../topos-plugin-${key}/package.json`, import.meta.url), 'utf8'),
    );
    const plugin = Object.freeze({ id: selected.id, version: manifest.version, generation });
    registry.beginActivation(plugin, manifest);
    await (selected.module as ToposPluginModule).activate(
      registrarFor(registry, plugin, manifest, cleanups),
    );
    await registry.completeActivation(plugin);
  }
  return Object.freeze({
    registry,
    async revoke(): Promise<void> {
      for (const close of cleanups.reverse()) {
        await close();
      }
    },
  });
}
