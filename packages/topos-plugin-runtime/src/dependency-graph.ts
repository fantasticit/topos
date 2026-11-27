import type { PluginDependencyDeclaration, ToposPluginManifest } from '@topos/plugin-contract';

import { satisfiesSemver } from './semver.js';

export type PluginDependencyIssueCode =
  | 'PLUGIN_DEPENDENCY_MISSING'
  | 'PLUGIN_OPTIONAL_DEPENDENCY_MISSING'
  | 'PLUGIN_DEPENDENCY_VERSION'
  | 'PLUGIN_OPTIONAL_DEPENDENCY_VERSION'
  | 'PLUGIN_DEPENDENCY_UNAVAILABLE'
  | 'PLUGIN_DEPENDENCY_CYCLE'
  | 'PLUGIN_DUPLICATE_ID';

export interface PluginDependencyIssue {
  readonly pluginId: string;
  readonly code: PluginDependencyIssueCode;
  readonly dependencyId: string;
}

export interface PluginGraphResolution {
  readonly ordered: readonly ToposPluginManifest[];
  readonly blocked: readonly PluginDependencyIssue[];
  readonly degraded: readonly PluginDependencyIssue[];
}

/** 从策略请求中剔除 required 依赖不在同一集合内的插件，直到集合对依赖传递闭合。 */
export function requiredPluginDependencyClosure(
  manifests: readonly ToposPluginManifest[],
  requested: ReadonlySet<string>,
): ReadonlySet<string> {
  const manifestsById = new Map(manifests.map((manifest) => [manifest.id, manifest]));
  const remaining = new Set([...requested].filter((id) => manifestsById.has(id)));
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of remaining) {
      const manifest = manifestsById.get(id);
      const missing = manifest?.capability.dependencies.some(
        (dependency) => dependency.required && !remaining.has(dependency.id),
      );
      if (missing === true) {
        remaining.delete(id);
        changed = true;
      }
    }
  }
  return remaining;
}

function issue(
  pluginId: string,
  code: PluginDependencyIssueCode,
  dependencyId: string,
): PluginDependencyIssue {
  return Object.freeze({ pluginId, code, dependencyId });
}

function dependencyIssue(
  plugin: ToposPluginManifest,
  dependency: PluginDependencyDeclaration,
  manifests: ReadonlyMap<string, ToposPluginManifest>,
): PluginDependencyIssue | undefined {
  const target = manifests.get(dependency.id);
  if (target === undefined) {
    return issue(
      plugin.id,
      dependency.required ? 'PLUGIN_DEPENDENCY_MISSING' : 'PLUGIN_OPTIONAL_DEPENDENCY_MISSING',
      dependency.id,
    );
  }
  if (!satisfiesSemver(target.version, dependency.range)) {
    return issue(
      plugin.id,
      dependency.required ? 'PLUGIN_DEPENDENCY_VERSION' : 'PLUGIN_OPTIONAL_DEPENDENCY_VERSION',
      dependency.id,
    );
  }
  return undefined;
}

function cycleMembers(
  candidates: readonly ToposPluginManifest[],
  dependencies: ReadonlyMap<string, readonly string[]>,
): ReadonlySet<string> {
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];
  const cycles = new Set<string>();

  function visit(id: string): void {
    if (visited.has(id)) {
      return;
    }
    const activeIndex = stack.indexOf(id);
    if (activeIndex >= 0) {
      for (const member of stack.slice(activeIndex)) {
        cycles.add(member);
      }
      return;
    }
    visiting.add(id);
    stack.push(id);
    for (const dependency of dependencies.get(id) ?? []) {
      if (visiting.has(dependency)) {
        const start = stack.indexOf(dependency);
        for (const member of stack.slice(start)) {
          cycles.add(member);
        }
      } else {
        visit(dependency);
      }
    }
    stack.pop();
    visiting.delete(id);
    visited.add(id);
  }

  for (const candidate of candidates) {
    visit(candidate.id);
  }
  return cycles;
}

function topologicalOrder(
  candidates: readonly ToposPluginManifest[],
  dependencies: ReadonlyMap<string, readonly string[]>,
): readonly ToposPluginManifest[] {
  const byId = new Map(candidates.map((one) => [one.id, one]));
  const degree = new Map(candidates.map((one) => [one.id, 0]));
  const consumers = new Map<string, string[]>();
  for (const candidate of candidates) {
    for (const dependency of dependencies.get(candidate.id) ?? []) {
      degree.set(candidate.id, (degree.get(candidate.id) ?? 0) + 1);
      const list = consumers.get(dependency) ?? [];
      list.push(candidate.id);
      consumers.set(dependency, list);
    }
  }
  const ready = candidates
    .filter((one) => degree.get(one.id) === 0)
    .map((one) => one.id)
    .sort();
  const ordered: ToposPluginManifest[] = [];
  while (ready.length > 0) {
    const id = ready.shift();
    if (id === undefined) {
      break;
    }
    const manifest = byId.get(id);
    if (manifest !== undefined) {
      ordered.push(manifest);
    }
    for (const consumer of (consumers.get(id) ?? []).sort()) {
      const next = (degree.get(consumer) ?? 0) - 1;
      degree.set(consumer, next);
      if (next === 0) {
        ready.push(consumer);
        ready.sort();
      }
    }
  }
  return Object.freeze(ordered);
}

/** 可选调用关系只作为排序偏好；不能使原本可加载的依赖图成环。 */
function addOptionalOrdering(
  candidates: readonly ToposPluginManifest[],
  dependencies: Map<string, readonly string[]>,
): void {
  const reaches = (from: string, target: string): boolean => {
    const pending = [from];
    const visited = new Set<string>();
    while (pending.length > 0) {
      const id = pending.pop()!;
      if (id === target) {
        return true;
      }
      if (!visited.has(id)) {
        visited.add(id);
        pending.push(...(dependencies.get(id) ?? []));
      }
    }
    return false;
  };
  for (const candidate of candidates) {
    const optional = candidate.capability.dependencies
      .filter((entry) => !entry.required && dependencies.has(entry.id))
      .sort((left, right) => left.id.localeCompare(right.id));
    for (const entry of optional) {
      const target = candidates.find((one) => one.id === entry.id)!;
      if (satisfiesSemver(target.version, entry.range) && !reaches(entry.id, candidate.id)) {
        dependencies.set(candidate.id, [...(dependencies.get(candidate.id) ?? []), entry.id]);
      }
    }
  }
}

export function resolvePluginGraph(input: readonly ToposPluginManifest[]): PluginGraphResolution {
  const manifests = new Map<string, ToposPluginManifest>();
  const blocked: PluginDependencyIssue[] = [];
  const duplicateIds = new Set<string>();
  for (const manifest of [...input].sort((left, right) => left.id.localeCompare(right.id))) {
    if (manifests.has(manifest.id)) {
      duplicateIds.add(manifest.id);
    } else {
      manifests.set(manifest.id, manifest);
    }
  }
  for (const id of duplicateIds) {
    manifests.delete(id);
    blocked.push(issue(id, 'PLUGIN_DUPLICATE_ID', id));
  }

  const degraded: PluginDependencyIssue[] = [];
  const initiallyBlocked = new Set(blocked.map((one) => one.pluginId));
  for (const manifest of manifests.values()) {
    for (const dependency of manifest.capability.dependencies) {
      const found = dependencyIssue(manifest, dependency, manifests);
      if (found === undefined) {
        continue;
      }
      (dependency.required ? blocked : degraded).push(found);
      if (dependency.required) {
        initiallyBlocked.add(manifest.id);
      }
    }
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const manifest of manifests.values()) {
      if (initiallyBlocked.has(manifest.id)) {
        continue;
      }
      const unavailable = manifest.capability.dependencies.find(
        (one) => one.required && initiallyBlocked.has(one.id),
      );
      if (unavailable !== undefined) {
        initiallyBlocked.add(manifest.id);
        blocked.push(issue(manifest.id, 'PLUGIN_DEPENDENCY_UNAVAILABLE', unavailable.id));
        changed = true;
      }
    }
  }

  const candidates = [...manifests.values()].filter((one) => !initiallyBlocked.has(one.id));
  const candidateIds = new Set(candidates.map((one) => one.id));
  const dependencies = new Map(
    candidates.map((manifest) => [
      manifest.id,
      manifest.capability.dependencies
        .filter(
          (one) =>
            one.required &&
            candidateIds.has(one.id) &&
            satisfiesSemver(manifests.get(one.id)?.version ?? '', one.range),
        )
        .map((one) => one.id),
    ]),
  );
  addOptionalOrdering(candidates, dependencies);
  const cycles = cycleMembers(candidates, dependencies);
  for (const pluginId of [...cycles].sort()) {
    const dependencyId = (dependencies.get(pluginId) ?? []).find((one) => cycles.has(one));
    blocked.push(issue(pluginId, 'PLUGIN_DEPENDENCY_CYCLE', dependencyId ?? pluginId));
  }
  const ordered = topologicalOrder(
    candidates.filter((one) => !cycles.has(one.id)),
    new Map(
      [...dependencies]
        .filter(([id]) => !cycles.has(id))
        .map(([id, values]) => [id, values.filter((one) => !cycles.has(one))]),
    ),
  );
  const compareIssues = (left: PluginDependencyIssue, right: PluginDependencyIssue) =>
    left.pluginId.localeCompare(right.pluginId) ||
    left.dependencyId.localeCompare(right.dependencyId);
  return Object.freeze({
    ordered,
    blocked: Object.freeze(blocked.sort(compareIssues)),
    degraded: Object.freeze(degraded.sort(compareIssues)),
  });
}
