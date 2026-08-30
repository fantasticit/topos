import type { UiModule } from './module.js';
import type { UiDisposer, UiExtensionRegistry } from './types.js';
import type { PresentationRegistry } from './presentation-types.js';
import type { UiServicesFactory } from './services.js';

interface ModuleState {
  readonly module: UiModule;
  enabled: boolean;
  generation: number;
  connectionGeneration: number;
  ready: Promise<void>;
  ui?: UiDisposer | undefined;
  presentation?: UiDisposer | undefined;
  connection?: UiDisposer | undefined;
}

/** 座位、呈现及非视觉连接共享一个 owner 的启停边界。 */
class UiModuleHost {
  private readonly states = new Map<string, ModuleState>();
  private readonly enabledIntents = new Map<string, boolean>();
  private services: UiServicesFactory | undefined;

  constructor(
    private readonly ui: UiExtensionRegistry,
    private readonly presentations: PresentationRegistry,
    private readonly onError: (owner: string, error: unknown) => void,
  ) {}

  module(owner: string): UiModule | undefined {
    return this.states.get(owner)?.module;
  }

  install(module: UiModule): { readonly ready: Promise<void>; readonly dispose: UiDisposer } {
    if (this.states.has(module.owner)) {
      throw new Error(`插件 ${module.owner} 的界面模块已安装。`);
    }
    const state: ModuleState = {
      module,
      enabled: this.enabledIntents.get(module.owner) ?? true,
      generation: 0,
      connectionGeneration: 0,
      ready: Promise.resolve(),
    };
    this.states.set(module.owner, state);
    state.ready = state.enabled ? this.start(state) : Promise.resolve();
    return {
      ready: state.ready,
      dispose: () => {
        if (this.states.get(module.owner) !== state) {
          return;
        }
        this.stop(state);
        this.states.delete(module.owner);
      },
    };
  }

  setEnabled(owner: string, enabled: boolean): Promise<void> {
    // 能力清单可先于模块到达；卸载是实例生命周期，不撤销用户的启用选择。
    this.enabledIntents.set(owner, enabled);
    const state = this.states.get(owner);
    if (state === undefined) {
      return Promise.resolve();
    }
    if (state.enabled === enabled) {
      return state.ready;
    }
    state.enabled = enabled;
    this.stop(state);
    state.ready = enabled ? this.start(state) : Promise.resolve();
    return state.ready;
  }

  setServices(services: UiServicesFactory | undefined): void {
    if (services === this.services) {
      return;
    }
    this.services = services;
    for (const state of this.states.values()) {
      this.disconnect(state);
      this.connect(state);
    }
  }

  private report(owner: string, error: unknown): void {
    try {
      this.onError(owner, error);
    } catch {
      // 观察者不能阻断资源清理或独立插件的生命周期。
    }
  }

  private dispose(state: ModuleState, dispose: UiDisposer | undefined): void {
    try {
      dispose?.();
    } catch (error) {
      this.report(state.module.owner, error);
    }
  }

  private disconnect(state: ModuleState): void {
    state.connectionGeneration += 1;
    const dispose = state.connection;
    state.connection = undefined;
    this.dispose(state, dispose);
  }

  private stop(state: ModuleState): void {
    state.generation += 1;
    this.disconnect(state);
    this.dispose(state, state.ui);
    state.ui = undefined;
    this.dispose(state, () => this.ui.disposeOwner(state.module.owner));
    this.dispose(state, state.presentation);
    state.presentation = undefined;
  }

  private async start(state: ModuleState): Promise<void> {
    const { module, generation } = state;
    let presentation: UiDisposer | undefined;
    try {
      if (module.presentation !== undefined) {
        presentation = this.presentations.register(module.owner, module.presentation);
        state.presentation = presentation;
      }
      const dispose = await this.ui.activate(module.owner, module.activateUi);
      if (state.generation !== generation) {
        this.dispose(state, dispose);
        return;
      }
      state.ui = dispose;
      this.connect(state);
    } catch (error) {
      this.dispose(state, presentation);
      if (state.presentation === presentation) {
        state.presentation = undefined;
      }
      this.report(module.owner, error);
      throw error;
    }
  }

  private connect(state: ModuleState): void {
    const factory = this.services;
    const connect = state.module.connect;
    if (
      factory === undefined ||
      connect === undefined ||
      state.ui === undefined ||
      !state.enabled
    ) {
      return;
    }
    const generation = state.connectionGeneration;
    const accept = (dispose: void | UiDisposer): void => {
      if (typeof dispose !== 'function') {
        return;
      }
      if (state.connectionGeneration !== generation) {
        this.dispose(state, dispose);
      } else {
        state.connection = dispose;
      }
    };
    try {
      const result = connect(factory(state.module.owner));
      if (result === undefined || typeof result === 'function') {
        accept(result);
      } else {
        void Promise.resolve(result).then(accept, (error: unknown) =>
          this.report(state.module.owner, error),
        );
      }
    } catch (error) {
      this.report(state.module.owner, error);
    }
  }
}

export function createUiModuleHost(
  ui: UiExtensionRegistry,
  presentations: PresentationRegistry,
  onError: (owner: string, error: unknown) => void,
) {
  return new UiModuleHost(ui, presentations, onError);
}
