import { useEffect, useRef, useState } from 'react';
import { Button, Popover, Tooltip } from 'antd';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { Mic } from '@topos/ui/icons.js';
import { useVoiceComposer, type VoiceView } from './use-voice-composer.js';
import { VoiceState, type VoiceActions } from './VoiceStates.js';
import './voice-input.css';

/** 这几屏里 Esc 等于「取消录音」；失败与待复制的两屏要用户明确放弃，Esc 不丢录音。 */
const ESCAPABLE: ReadonlySet<VoiceView['kind']> = new Set([
  'preparing',
  'recording',
  'transcribing',
  'microphone',
]);

/** 平台给的「设置 → 模型」跳转句柄；宿主没给时不画对应按钮。 */
function useModelSettings(client: PluginSurfaceClient): (() => void) | undefined {
  const [handle, setHandle] = useState<string>();
  useEffect(() => {
    let alive = true;
    void client.call('navigation.targets').then(
      (value) => {
        const target = (value as { targets?: Record<string, string> })?.targets?.configureModel;
        if (alive && typeof target === 'string') {
          setHandle(target);
        }
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [client]);
  return handle === undefined
    ? undefined
    : () => {
        void client.call('navigation.open', { handle }).catch(() => undefined);
      };
}

/** 系统麦克风权限页；平台打不开时收起按钮，只留文字指引。 */
function useSystemSettings(client: PluginSurfaceClient): (() => void) | undefined {
  const [unsupported, setUnsupported] = useState(false);
  return unsupported
    ? undefined
    : () => {
        void client
          .call('system.openSettings', { section: 'microphone' })
          .catch(() => setUnsupported(true));
      };
}

function UnavailableNotice(props: {
  onClose(): void;
  openModelSettings?: (() => void) | undefined;
}) {
  const action = useRef<HTMLButtonElement>(null);
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    (action.current ?? container.current)?.focus();
  }, []);
  return (
    <div
      ref={container}
      tabIndex={-1}
      className="voice-unavailable"
      role="dialog"
      aria-labelledby="voice-unavailable-title"
      data-voice-state="unavailable"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          props.onClose();
        }
      }}
    >
      <p id="voice-unavailable-title" className="voice-notice-title">
        尚未配置语音转写
      </p>
      <p>语音输入需要一个支持语音转写的模型来源。请在「设置 → 模型」中添加此类来源后重试。</p>
      {props.openModelSettings === undefined ? null : (
        <Button
          ref={action}
          type="primary"
          shape="round"
          onClick={() => {
            props.onClose();
            props.openModelSettings?.();
          }}
        >
          打开模型设置
        </Button>
      )}
    </div>
  );
}

/** 输入框动作位的麦克风：点开录音，转写结果插入草稿光标处；用户选「转写并发送任务」时才发送。 */
export function VoiceTranscription({ client }: { client: PluginSurfaceClient }) {
  const voice = useVoiceComposer(client);
  const openModelSettings = useModelSettings(client);
  const openSystemSettings = useSystemSettings(client);
  const mic = useRef<HTMLButtonElement>(null);
  const wasActive = useRef(false);
  const active = voice.view.kind !== 'idle';
  useEffect(() => {
    if (!active && wasActive.current) {
      mic.current?.focus();
    }
    wasActive.current = active;
  }, [active]);
  const closeUnavailable = () => {
    voice.closeUnavailable();
    mic.current?.focus();
  };
  if (!active) {
    return (
      <Popover
        trigger="click"
        open={voice.unavailable}
        onOpenChange={(open) => {
          if (!open) {
            voice.closeUnavailable();
          }
        }}
        content={
          <UnavailableNotice onClose={closeUnavailable} openModelSettings={openModelSettings} />
        }
      >
        <Tooltip title="语音输入">
          <Button
            ref={mic}
            type="text"
            shape="circle"
            aria-label="语音输入"
            aria-haspopup="dialog"
            icon={<Mic size={18} />}
            onClick={() => {
              void voice.press();
            }}
          />
        </Tooltip>
      </Popover>
    );
  }
  // 「打开模型设置」不放弃录音：修好来源回来还能重试。
  const actions: VoiceActions = {
    source: voice.source,
    finish: voice.finish,
    cancel: voice.cancel,
    retry: () => {
      void voice.retry();
    },
    chooseFile: (file) => {
      void voice.chooseFile(file);
    },
    openModelSettings,
    openSystemSettings,
  };
  return (
    <section
      className="voice-composer"
      aria-label="语音输入"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && ESCAPABLE.has(voice.view.kind)) {
          event.preventDefault();
          event.stopPropagation();
          voice.cancel();
        }
      }}
    >
      <VoiceState view={voice.view} actions={actions} />
    </section>
  );
}
