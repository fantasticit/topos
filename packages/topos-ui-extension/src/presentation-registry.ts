import type { UiDisposer } from './types.js';
import type {
  ReplayPresentation,
  AssigneePresentation,
  PluginPresentationManifest,
  PresentationRegistry,
  ProcessKindPresentation,
  ToolPresentation,
  ToolPresentationPattern,
  PresentationIcon,
  PresentationRegistryOptions,
} from './presentation-types.js';
import { assertOwner } from './registry-validation.js';
import { createRegistryNotifications } from './registry-notifications.js';
import { patternEntries, patternedTool } from './presentation-patterns.js';
import { iconEntries, validateIconReferences, reportIconWarnings } from './presentation-icons.js';

type Owned<T> = T & { readonly owner: string };

function batchFor<T>(
  owner: string,
  target: Map<string, Owned<T>>,
  entries: Readonly<Record<string, T>>,
) {
  const rows = Object.entries(entries).map(
    ([key, value]) => [key, Object.freeze({ ...value, owner })] as const,
  );
  return {
    validate(): void {
      for (const [key] of rows) {
        const existing = target.get(key);
        if (existing !== undefined) {
          throw new Error(`呈现键 ${key} 已由 ${existing.owner} 注册。`);
        }
      }
    },
    insert(): void {
      for (const [key, value] of rows) {
        target.set(key, value);
      }
    },
    dispose(): void {
      for (const [key, value] of rows) {
        if (target.get(key) === value) {
          target.delete(key);
        }
      }
    },
  };
}

export function createPresentationRegistry(
  options: PresentationRegistryOptions = {},
): PresentationRegistry {
  const icons = new Map<string, Owned<PresentationIcon>>();
  const replay = new Map<string, Owned<ReplayPresentation>>();
  const tools = new Map<string, Owned<ToolPresentation>>();
  const patterns = new Map<string, Owned<ToolPresentationPattern>>();
  const assignees = new Map<string, Owned<AssigneePresentation>>();
  const processKinds = new Map<string, Owned<ProcessKindPresentation>>();
  const { notify, subscribe } = createRegistryNotifications(options);
  const disposeOwner = (owner: string): void => {
    let changed = false;
    for (const target of [icons, tools, assignees, processKinds, patterns, replay] as const) {
      for (const [key, value] of target) {
        if (value.owner === owner) {
          target.delete(key);
          changed = true;
        }
      }
    }
    if (changed) {
      notify();
    }
  };
  const register = (owner: string, manifest: PluginPresentationManifest): UiDisposer => {
    assertOwner(owner);
    const contributedIcons = iconEntries(owner, manifest.icons ?? {});
    const warnings = validateIconReferences(
      owner,
      manifest,
      (key) => Object.hasOwn(contributedIcons, key) || icons.has(key),
      options,
    );
    const batches = [
      batchFor(owner, icons, contributedIcons),
      batchFor(owner, replay, manifest.replay ?? {}),
      batchFor(owner, tools, manifest.tools ?? {}),
      batchFor(owner, assignees, manifest.assignees ?? {}),
      batchFor(owner, processKinds, manifest.processKinds ?? {}),
      batchFor(owner, patterns, patternEntries(manifest.toolPatterns ?? [])),
    ];
    for (const batch of batches) {
      batch.validate();
    }
    for (const batch of batches) {
      batch.insert();
    }
    notify();
    reportIconWarnings(owner, warnings, options);
    let disposed = false;
    return () => {
      if (disposed) {
        return;
      }
      disposed = true;
      for (const batch of batches) {
        batch.dispose();
      }
      notify();
    };
  };
  return {
    register,
    icon: (key) => icons.get(key),
    replay: (key) => replay.get(key),
    tool: (name) => tools.get(name) ?? patternedTool(name, patterns),
    assignee: (key) => assignees.get(key),
    processKind: (key) => processKinds.get(key),
    subscribe,
    disposeOwner,
  };
}
