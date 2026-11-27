import {
  installPreviewOf,
  installReceiptOf,
  type PluginInstallPreview,
  type PluginPackageAction,
  type PluginInstallReceipt,
  type PluginManagementBridge,
} from '@/features/capabilities/model/plugin-management.js';

export interface PluginInstallState {
  readonly phase:
    | 'idle'
    | 'inspecting'
    | 'preview'
    | 'confirming'
    | 'cancelling'
    | 'uncertain'
    | 'result'
    | 'error';
  readonly preview?: PluginInstallPreview;
  readonly receipt?: PluginInstallReceipt;
}
/** 窗口只持有确认身份；提交事实由宿主账本决定。晚到的检查必须撤销。 */
export class PluginInstallFlow {
  private state: PluginInstallState = { phase: 'idle' };
  private generation = 0;
  private listeners = new Set<() => void>();
  constructor(private readonly bridge: PluginManagementBridge) {}
  getSnapshot = (): PluginInstallState => this.state;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  private publish(state: PluginInstallState): void {
    this.state = state;
    this.listeners.forEach((listener) => listener());
  }
  async inspect(source: string, action: PluginPackageAction = 'install'): Promise<void> {
    if (this.state.phase === 'confirming' || this.state.phase === 'cancelling') {
      return;
    }
    const generation = ++this.generation;
    this.publish({ phase: 'inspecting' });
    try {
      const params: Record<string, unknown> = { source };
      if (action === 'uninstall') {
        delete params.source;
        params.pluginId = source;
      }
      if (action === 'restore') {
        delete params.source;
        params.operationId = source;
      }
      const preview = installPreviewOf(await this.bridge.call(`plugin.${action}.inspect`, params));
      if (generation !== this.generation) {
        await this.bridge.call('plugin.install.cancel', { operationId: preview.candidateId });
        return;
      }
      this.publish({ phase: 'preview', preview });
    } catch {
      if (generation === this.generation) {
        this.publish({ phase: 'error' });
      }
    }
  }
  adopt(preview: PluginInstallPreview): void {
    if (this.state.phase !== 'idle') {
      return;
    }
    ++this.generation;
    this.publish({ phase: 'preview', preview: installPreviewOf(preview) });
  }
  async confirm(): Promise<void> {
    const preview = this.state.preview;
    if (this.state.phase !== 'preview' || preview?.canInstall !== true) {
      return;
    }
    this.publish({ phase: 'confirming', preview });
    try {
      const receipt = installReceiptOf(
        await this.bridge.call('plugin.install.confirm', {
          candidateId: preview.candidateId,
          generation: preview.generation,
          confirmationToken: preview.confirmationToken,
        }),
      );
      this.publish({ phase: 'result', preview, receipt });
    } catch {
      this.publish({ phase: 'uncertain', preview });
    }
  }
  async reconcile(): Promise<void> {
    const preview = this.state.preview;
    if (preview === undefined || this.state.phase === 'confirming') {
      return;
    }
    this.publish({ ...this.state, phase: 'confirming' });
    try {
      const receipt = installReceiptOf(
        await this.bridge.call('plugin.install.status', { operationId: preview.candidateId }),
      );
      this.publish({ phase: 'result', preview, receipt });
    } catch {
      this.publish({ phase: 'uncertain', preview });
    }
  }
  async cancel(): Promise<void> {
    if (this.state.phase === 'confirming' || this.state.phase === 'cancelling') {
      return;
    }
    ++this.generation;
    const preview = this.state.preview;
    if (
      preview === undefined ||
      (this.state.phase === 'result' && this.state.receipt?.phase !== 'queued')
    ) {
      this.publish({ phase: 'idle' });
      return;
    }
    this.publish({ phase: 'cancelling', preview });
    try {
      const receipt = installReceiptOf(
        await this.bridge.call('plugin.install.cancel', { operationId: preview.candidateId }),
      );
      this.publish(
        receipt.phase === 'cancelled' ? { phase: 'idle' } : { phase: 'result', preview, receipt },
      );
    } catch {
      this.publish({ phase: 'uncertain', preview });
    }
  }
}
