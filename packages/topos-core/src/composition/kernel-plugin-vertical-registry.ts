import type { PluginId } from '../plugin/types.js';

import { KernelPluginContribError } from './kernel-plugin-contrib.js';
import type {
  OwnedPluginCliCommand,
  OwnedPluginContribution,
  OwnedPluginControlMethod,
  PluginCapability,
  PluginCliCommand,
  PluginControlMethod,
  PluginDiagnostic,
  PluginEventPresentation,
  PluginProcessLifecycle,
  PluginRuntimeContextContribution,
  PluginScopedService,
} from './plugin-contributions.js';

export interface VerticalPluginFace {
  addCapability(capability: PluginCapability): void;
  addControlMethod(method: PluginControlMethod): void;
  addCliCommand(command: PluginCliCommand): void;
  addProcessLifecycle(lifecycle: PluginProcessLifecycle): void;
  addDiagnostic(diagnostic: PluginDiagnostic): void;
  addEventPresentation(presentation: PluginEventPresentation): void;
  addScopedService(service: PluginScopedService): void;
  addRuntimeContext(context: PluginRuntimeContextContribution): void;
}

export interface VerticalPluginRegistry {
  readonly capabilities: readonly OwnedPluginContribution<PluginCapability>[];
  readonly controlMethods: readonly OwnedPluginControlMethod[];
  readonly cliCommands: readonly OwnedPluginCliCommand[];
  readonly processLifecycles: readonly OwnedPluginContribution<PluginProcessLifecycle>[];
  readonly diagnostics: readonly OwnedPluginContribution<PluginDiagnostic>[];
  readonly eventPresentations: readonly OwnedPluginContribution<PluginEventPresentation>[];
  readonly scopedServices: readonly OwnedPluginContribution<PluginScopedService>[];
  readonly runtimeContexts: readonly OwnedPluginContribution<PluginRuntimeContextContribution>[];
  forPlugin(pluginId: PluginId): VerticalPluginFace;
  disposePlugin(pluginId: PluginId): void;
}

export interface VerticalPluginRegistryOptions {
  readonly reservedCliCommands?: readonly string[] | undefined;
}

const LOCAL_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/;

function assertName(pluginId: PluginId, kind: string, name: string): void {
  if (!LOCAL_NAME.test(name)) {
    throw new KernelPluginContribError(
      pluginId,
      `插件 ${pluginId} 的${kind}名称 ${JSON.stringify(name)} 不合法：` +
        '须以字母开头，只能包含字母、数字、下划线与连字符。',
    );
  }
}

function dropOwned<T extends { readonly pluginId: PluginId }>(
  values: T[],
  pluginId: PluginId,
): void {
  for (let index = values.length - 1; index >= 0; index -= 1) {
    if (values[index]?.pluginId === pluginId) {
      values.splice(index, 1);
    }
  }
}

function assertUnique(pluginId: PluginId, exists: boolean, message: string): void {
  if (exists) {
    throw new KernelPluginContribError(pluginId, message);
  }
}

export function createVerticalPluginRegistry(
  options: VerticalPluginRegistryOptions = {},
): VerticalPluginRegistry {
  const capabilities: OwnedPluginContribution<PluginCapability>[] = [];
  const controlMethods: OwnedPluginControlMethod[] = [];
  const cliCommands: OwnedPluginCliCommand[] = [];
  const processLifecycles: OwnedPluginContribution<PluginProcessLifecycle>[] = [];
  const diagnostics: OwnedPluginContribution<PluginDiagnostic>[] = [];
  const eventPresentations: OwnedPluginContribution<PluginEventPresentation>[] = [];
  const scopedServices: OwnedPluginContribution<PluginScopedService>[] = [];
  const runtimeContexts: OwnedPluginContribution<PluginRuntimeContextContribution>[] = [];
  const reservedCliCommands = new Set(options.reservedCliCommands ?? []);

  const faceOf = (pluginId: PluginId): VerticalPluginFace => ({
    addCapability(contribution): void {
      assertName(pluginId, '能力', contribution.id);
      assertUnique(
        pluginId,
        capabilities.some((one) => one.contribution.id === contribution.id),
        `能力 ${contribution.id} 已被注册。`,
      );
      capabilities.push({ pluginId, contribution });
    },
    addControlMethod(contribution): void {
      assertName(pluginId, '控制方法', contribution.name);
      const method = `${pluginId}.${contribution.name}`;
      assertUnique(
        pluginId,
        controlMethods.some((one) => one.method === method),
        `控制方法 ${method} 已被注册。`,
      );
      controlMethods.push({ pluginId, method, contribution });
    },
    addCliCommand(command): void {
      assertName(pluginId, '命令', command.name);
      const occupied = reservedCliCommands.has(command.name)
        ? '核心命令'
        : cliCommands.find((one) => one.command.name === command.name)?.pluginId;
      assertUnique(
        pluginId,
        occupied !== undefined,
        `顶层命令 ${command.name} 已被 ${occupied} 占用，插件命令未注册。`,
      );
      cliCommands.push({ pluginId, command });
    },
    addProcessLifecycle(contribution): void {
      addOwnedUnique(processLifecycles, pluginId, '进程生命周期', contribution);
    },
    addEventPresentation(contribution): void {
      addOwnedUnique(eventPresentations, pluginId, '事件呈现', contribution);
    },
    addDiagnostic(contribution): void {
      addOwnedUnique(diagnostics, pluginId, '诊断项', contribution);
    },
    addScopedService(contribution): void {
      assertScopedService(pluginId, contribution, scopedServices);
      scopedServices.push({ pluginId, contribution });
    },
    addRuntimeContext(contribution): void {
      addOwnedUnique(runtimeContexts, pluginId, '运行上下文贡献', contribution);
    },
  });

  return {
    get capabilities() {
      return Object.freeze([...capabilities]);
    },
    get controlMethods() {
      return Object.freeze([...controlMethods]);
    },
    get cliCommands() {
      return Object.freeze([...cliCommands]);
    },
    get processLifecycles() {
      return Object.freeze([...processLifecycles]);
    },
    get eventPresentations() {
      return Object.freeze([...eventPresentations]);
    },
    get diagnostics() {
      return Object.freeze([...diagnostics]);
    },
    get scopedServices() {
      return Object.freeze([...scopedServices]);
    },
    get runtimeContexts() {
      return Object.freeze([...runtimeContexts]);
    },
    forPlugin: faceOf,
    disposePlugin(pluginId): void {
      dropOwned(capabilities, pluginId);
      dropOwned(controlMethods, pluginId);
      dropOwned(cliCommands, pluginId);
      dropOwned(processLifecycles, pluginId);
      dropOwned(diagnostics, pluginId);
      dropOwned(eventPresentations, pluginId);
      dropOwned(scopedServices, pluginId);
      dropOwned(runtimeContexts, pluginId);
    },
  };
}

function addOwnedUnique<T extends { readonly id: string }>(
  values: OwnedPluginContribution<T>[],
  pluginId: PluginId,
  kind: string,
  contribution: T,
): void {
  assertName(pluginId, kind, contribution.id.replaceAll('.', '-'));
  assertUnique(
    pluginId,
    values.some((one) => one.pluginId === pluginId && one.contribution.id === contribution.id),
    `${kind} ${contribution.id} 已被本插件注册。`,
  );
  values.push({ pluginId, contribution });
}

function assertScopedService(
  pluginId: PluginId,
  contribution: PluginScopedService,
  scopedServices: readonly OwnedPluginContribution<PluginScopedService>[],
): void {
  assertUnique(
    pluginId,
    !/^(?:@[A-Za-z0-9_-]+\/)?[A-Za-z][A-Za-z0-9_.-]*$/.test(contribution.key),
    '作用域对象键不合法。',
  );
  assertUnique(
    pluginId,
    scopedServices.some(
      (one) =>
        one.contribution.scope === contribution.scope && one.contribution.key === contribution.key,
    ),
    `${contribution.scope} 作用域对象 ${contribution.key} 已被注册。`,
  );
}
