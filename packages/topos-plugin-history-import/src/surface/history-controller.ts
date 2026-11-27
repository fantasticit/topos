import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
export type HistoryPort = Pick<PluginSurfaceClient, 'callControl'>;
export interface HistorySource {
  id: string;
  label: string;
  format: string;
  availability: string;
}
export interface HistoryCandidate {
  id: string;
  name: string;
  bytes: number;
}
export interface HistoryPreview {
  previewId: string;
  publisher: 'available' | 'unavailable';
  history: {
    messages: { key: string; role: 'user' | 'assistant'; text: string }[];
    evidence: { key: string; text: string }[];
    losses: string[];
  };
}
interface HistoryState {
  sources: HistorySource[];
  items: HistoryCandidate[];
  preview?: HistoryPreview | undefined;
  receipt?: { sessionId: string } | undefined;
  pending: boolean;
  error: string;
  scanned: boolean;
}
/** 当前来源预览是唯一提交依据；取消与换源立即使旧响应失效。 */
export class HistoryController {
  private state: HistoryState = {
    sources: [],
    items: [],
    pending: false,
    error: '',
    scanned: false,
  };
  private listeners = new Set<() => void>();
  private generation = 0;
  private requestId: string | undefined;
  constructor(private readonly client: HistoryPort) {}
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(patch: Partial<HistoryState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }
  private async perform(action: (owner: number) => Promise<void>, error: string): Promise<boolean> {
    if (this.state.pending) {
      return false;
    }
    const owner = ++this.generation;
    this.publish({ pending: true, error: '' });
    try {
      await action(owner);
      return true;
    } catch {
      if (owner === this.generation) {
        this.publish({ error });
      }
      return false;
    } finally {
      if (owner === this.generation) {
        this.publish({ pending: false });
      }
    }
  }
  dispose() {
    ++this.generation;
    this.listeners.clear();
  }
  async sources() {
    return this.perform(async (owner) => {
      const sources = await this.client.callControl('history-import.sources', {});
      if (!Array.isArray(sources)) {
        throw new Error('INVALID_SOURCES');
      }
      if (owner === this.generation) {
        this.publish({ sources: sources as HistorySource[] });
      }
    }, '无法读取来源列表。请确认插件已启用后重新读取。');
  }
  async scan(sourceId: string, directory: string) {
    this.requestId = undefined;
    return this.perform(async (owner) => {
      this.publish({ items: [], preview: undefined, receipt: undefined, scanned: false });
      const response = (await this.client.callControl('history-import.scan', {
        sourceId,
        directory,
      })) as { items: HistoryCandidate[] };
      if (!Array.isArray(response.items)) {
        throw new Error('INVALID_SCAN');
      }
      if (owner === this.generation) {
        this.publish({ items: response.items, scanned: true });
      }
    }, '扫描未完成。请确认目录可读、来源格式受支持，或选择更具体的目录后重试。');
  }
  async preview(candidateId: string) {
    if (!this.state.items.some((item) => item.id === candidateId)) {
      return false;
    }
    return this.perform(async (owner) => {
      this.publish({ preview: undefined, receipt: undefined });
      const preview = (await this.client.callControl('history-import.preview', {
        candidateId,
      })) as HistoryPreview;
      if (typeof preview?.previewId !== 'string' || !Array.isArray(preview.history?.messages)) {
        throw new Error('INVALID_PREVIEW');
      }
      if (owner === this.generation) {
        this.requestId = crypto.randomUUID();
        this.publish({ preview });
      }
    }, '历史无法预览。文件可能已变化、格式不受支持或超出读取范围，请重新扫描。');
  }
  closePreview() {
    this.requestId = undefined;
    this.publish({ preview: undefined });
  }
  async commit() {
    const preview = this.state.preview;
    if (!preview || preview.publisher !== 'available' || !this.requestId) {
      return false;
    }
    const requestId = this.requestId;
    return this.perform(async (owner) => {
      const receipt = (await this.client.callControl('history-import.commit', {
        previewId: preview.previewId,
        requestId,
      })) as { sessionId: string };
      if (typeof receipt?.sessionId !== 'string') {
        throw new Error('INVALID_RECEIPT');
      }
      if (owner === this.generation) {
        this.publish({ receipt, preview: undefined });
      }
    }, '导入结果尚未确认，请保留当前预览后重试，不要重复扫描或提交其他副本。');
  }
  async cancel() {
    const owner = ++this.generation;
    this.requestId = undefined;
    this.publish({
      items: [],
      preview: undefined,
      receipt: undefined,
      pending: true,
      scanned: false,
      error: '',
    });
    try {
      await this.client.callControl('history-import.cancel', {});
      return true;
    } catch {
      if (owner === this.generation) {
        this.publish({ error: '取消结果未确认，请重新读取来源后重试。' });
      }
      return false;
    } finally {
      if (owner === this.generation) {
        this.publish({ pending: false });
      }
    }
  }
}
