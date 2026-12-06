/**
 * 失败块的「下一步」从哪里落地（U01）。
 *
 * 失败块在转录里，而「重发」与「打开模型菜单」都属于输入框：重发必须走输入框那条提交路径，
 * 才带得上此刻选中的模型、模型组或引擎与权限档；模型菜单也只挂在输入框上。于是由输入框把
 * 这几件事登记到这里（一个窗口同一时刻只有一个输入坞），失败块经它调用。没有登记时失败块
 * 不摆按钮——不摆点了没反应的按钮。
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { modelSourceSection } from '@/features/models/model/index.js';

export interface FailureRecoveryPort {
  /** 后台服务是否在线；断连时「重试」禁用并就地说明。 */
  readonly connected: boolean;
  /** 重发失败那一轮的原指令；找不到原指令时为 `undefined`。完成即宿主已受理。 */
  retryOf(rowId: string): (() => Promise<void>) | undefined;
  /** 打开「设置 → 模型」并定位到该来源；`edit` 时直接打开该来源的编辑。 */
  openModelSettings(sourceKey: string | undefined, edit: boolean): void;
  pickModel(): void;
}

/** 输入框交给这里的原料。 */
export interface ComposerRecoverySource {
  readonly connected: boolean;
  readonly rows: readonly GuiRow[];
  send(text: string): Promise<void>;
  /** 打开输入框的模型菜单；此刻没有挂出来即 `false`。 */
  openModelMenu(): boolean;
  /** 打开「设置 → 模型」；`section` 定位到某个来源。 */
  openSettings(section?: string): void;
}

/** 失败那一行之前最近的用户指令，即这一轮的原指令。 */
export function failedTurnPromptOf(rows: readonly GuiRow[], rowId: string): string | undefined {
  const index = rows.findIndex((row) => row.id === rowId);
  for (let at = index - 1; at >= 0; at -= 1) {
    const row = rows[at]!;
    if (row.role === 'user') {
      const text = row.text ?? row.preview ?? '';
      return text.trim() === '' ? undefined : text;
    }
  }
  return undefined;
}

export function recoveryPortOf(source: ComposerRecoverySource): FailureRecoveryPort {
  return {
    connected: source.connected,
    retryOf(rowId) {
      const text = failedTurnPromptOf(source.rows, rowId);
      return text === undefined ? undefined : () => source.send(text);
    },
    openModelSettings(sourceKey, edit) {
      source.openSettings(
        sourceKey === undefined ? undefined : modelSourceSection(sourceKey, edit),
      );
    },
    pickModel() {
      if (!source.openModelMenu()) {
        source.openSettings();
      }
    },
  };
}

let current: FailureRecoveryPort | undefined;
const listeners = new Set<() => void>();

function publish(port: FailureRecoveryPort | undefined) {
  current = port;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useFailureRecovery(): FailureRecoveryPort | undefined {
  return useSyncExternalStore(subscribe, () => current);
}

/** 输入框登记自己；卸载时撤回。连接状态变化时重新发布，失败块据此重绘。 */
export function usePublishFailureRecovery(source: ComposerRecoverySource): void {
  const latest = useRef(source);
  useEffect(() => {
    latest.current = source;
  });
  const { connected } = source;
  useEffect(() => {
    const port = recoveryPortOf({
      connected,
      get rows() {
        return latest.current.rows;
      },
      send: (text) => latest.current.send(text),
      openModelMenu: () => latest.current.openModelMenu(),
      openSettings: (section) => latest.current.openSettings(section),
    });
    publish(port);
    return () => {
      if (current === port) {
        publish(undefined);
      }
    };
  }, [connected]);
}
