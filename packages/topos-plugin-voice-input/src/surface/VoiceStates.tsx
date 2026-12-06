import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, Input, Tooltip, Upload } from 'antd';
import { ArrowUp } from '@topos/ui/icons.js';
import { MAX_RECORDING_MINUTES } from './audio-recorder.js';
import type { VoiceView } from './use-voice-composer.js';

/** 录音替换区各屏共用的操作；缺席的按钮不画。 */
export interface VoiceActions {
  readonly source: string;
  /** `send` 为真时转写完成后直接发送任务。 */
  finish(send?: boolean): void;
  cancel(): void;
  retry(): void;
  chooseFile(file: Blob): void;
  openModelSettings?: (() => void) | undefined;
  openSystemSettings?: (() => void) | undefined;
}

function clock(seconds: number): string {
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;
}

/** 进入一屏时把焦点交给它的主操作，键盘用户不必从头找。 */
function useInitialFocus<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return ref;
}

/** 改用音频文件转写；文件不上传到别处，只交给当前转写来源。 */
function FileChoice(props: { readonly onChoose: (file: Blob) => void }) {
  return (
    <Upload
      accept="audio/wav,audio/mpeg,audio/mp4,audio/webm,audio/ogg"
      showUploadList={false}
      beforeUpload={(file) => {
        props.onChoose(file);
        return false;
      }}
    >
      <Button shape="round">选择音频文件</Button>
    </Upload>
  );
}

function Recording(props: {
  readonly view: Extract<VoiceView, { kind: 'recording' }>;
  readonly actions: VoiceActions;
}) {
  const done = useInitialFocus<HTMLButtonElement>();
  return (
    <div className="voice-card" data-voice-state="recording">
      <div className="voice-card-row">
        <span className="voice-dot" aria-hidden="true" />
        <span className="voice-card-label">正在录音</span>
        <span className="voice-clock" role="timer">
          {clock(props.view.seconds)}
        </span>
        <span className="voice-wave" aria-hidden="true">
          {props.view.levels.slice(-8).map((level, index) => (
            <i key={index} style={{ height: `${String(3 + Math.round(level * 13))}px` }} />
          ))}
        </span>
        <span className="voice-card-spacer" />
        <Button type="text" onClick={props.actions.cancel}>
          取消录音
        </Button>
        <Button ref={done} type="primary" shape="round" onClick={() => props.actions.finish()}>
          完成
        </Button>
        <Tooltip title="转写并发送任务">
          <Button
            shape="circle"
            aria-label="转写并发送任务"
            icon={<ArrowUp size={17} />}
            onClick={() => props.actions.finish(true)}
          />
        </Tooltip>
      </div>
      <div className="voice-card-row voice-card-foot">
        {props.actions.source === '' ? null : (
          <p className="voice-card-note" data-voice-source={props.actions.source}>
            由 {props.actions.source} 转写
          </p>
        )}
        <span className="voice-card-spacer" />
        <FileChoice onChoose={props.actions.chooseFile} />
      </div>
    </div>
  );
}

/** 没有按钮的等待屏也接住焦点：上一屏的按钮消失后 Esc 仍落在这一区里。 */
function Transcribing(props: { readonly limited: boolean; readonly submitting: boolean }) {
  const self = useInitialFocus<HTMLDivElement>();
  return (
    <div
      ref={self}
      tabIndex={-1}
      className="voice-card"
      data-voice-state="transcribing"
      role="status"
    >
      <span className="voice-card-pending" data-voice-submitting={props.submitting}>
        {props.submitting ? '正在转写，完成后发送' : '正在转写…'}
      </span>
      {props.limited ? (
        <p className="voice-card-note" data-voice-limit="true">
          录音已达 {MAX_RECORDING_MINUTES} 分钟上限，已自动结束并开始转写。
        </p>
      ) : null}
    </div>
  );
}

function Preparing() {
  const self = useInitialFocus<HTMLDivElement>();
  return (
    <div ref={self} tabIndex={-1} className="voice-card" data-voice-state="preparing" role="status">
      <span className="voice-card-pending">正在请求麦克风权限</span>
    </div>
  );
}

function Evidence(props: { readonly source: string; readonly detail: string }) {
  const [open, setOpen] = useState(false);
  if (props.detail === '') {
    return null;
  }
  return (
    <div className="voice-evidence">
      <Button
        type="text"
        size="small"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        icon={<span className="voice-evidence-caret" data-open={open} aria-hidden="true" />}
      >
        查看原始信息
      </Button>
      {open ? (
        <div className="voice-evidence-body">
          {props.source === '' ? null : <span>{props.source} 返回：</span>}
          <pre>{props.detail}</pre>
        </div>
      ) : null}
    </div>
  );
}

function Notice(props: {
  readonly state: string;
  readonly tone: 'danger' | 'warning';
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="voice-notice" data-voice-state={props.state} data-tone={props.tone}>
      <p className="voice-notice-title" role="alert">
        {props.title}
      </p>
      {props.children}
    </div>
  );
}

function Failed(props: {
  readonly view: Extract<VoiceView, { kind: 'failed' }>;
  readonly actions: VoiceActions;
}) {
  const primary = useInitialFocus<HTMLButtonElement>();
  const { actions } = props;
  const service = props.view.failure === 'service';
  return (
    <Notice state="failed" tone="danger" title="转写未完成，录音已保留">
      <p {...(service ? { 'data-voice-source': actions.source } : {})}>
        {service
          ? `${actions.source} 未能完成转写。可以重试转写，或放弃这段录音。`
          : '未检测到语音，请重新录音。'}
      </p>
      <div className="voice-notice-actions">
        {service ? (
          <Button ref={primary} type="primary" shape="round" onClick={actions.retry}>
            重试
          </Button>
        ) : null}
        <Button shape="round" onClick={actions.cancel} {...(service ? {} : { ref: primary })}>
          放弃录音
        </Button>
        {service && actions.openModelSettings !== undefined ? (
          <Button shape="round" onClick={actions.openModelSettings}>
            打开模型设置
          </Button>
        ) : null}
        <FileChoice onChoose={actions.chooseFile} />
      </div>
      <Evidence source={actions.source} detail={props.view.detail} />
    </Notice>
  );
}

function Microphone(props: {
  readonly view: Extract<VoiceView, { kind: 'microphone' }>;
  readonly actions: VoiceActions;
}) {
  const primary = useInitialFocus<HTMLButtonElement>();
  const { view, actions } = props;
  const settings = view.permission ? actions.openSystemSettings : undefined;
  return (
    <Notice state="microphone" tone="warning" title="无法使用麦克风">
      {view.permission ? (
        <p>梅莉没有麦克风权限。请在「系统设置 → 隐私与安全性 → 麦克风」中允许梅莉，然后重试。</p>
      ) : null}
      {view.text === '' ? null : <p>{view.text}</p>}
      <div className="voice-notice-actions">
        {settings === undefined ? null : (
          <Button ref={primary} type="primary" shape="round" onClick={settings}>
            打开系统设置
          </Button>
        )}
        <Button
          shape="round"
          onClick={actions.cancel}
          {...(settings === undefined ? { ref: primary } : {})}
        >
          取消录音
        </Button>
        <FileChoice onChoose={actions.chooseFile} />
      </div>
    </Notice>
  );
}

function Review(props: {
  readonly view: Extract<VoiceView, { kind: 'review' }>;
  readonly actions: VoiceActions;
}) {
  const primary = useInitialFocus<HTMLButtonElement>();
  return (
    <Notice state="review" tone="danger" title="转写未完成，录音已保留">
      {props.view.error === '' ? null : <p>{props.view.error}</p>}
      <Input.TextArea
        aria-label="保留的转写文字，可选择复制"
        readOnly
        value={props.view.text}
        autoSize={{ minRows: 2, maxRows: 6 }}
      />
      <div className="voice-notice-actions">
        <Button ref={primary} shape="round" onClick={props.actions.cancel}>
          放弃录音
        </Button>
      </div>
    </Notice>
  );
}

/** 输入框替换区里的一屏；`idle` 不画。 */
export function VoiceState(props: { readonly view: VoiceView; readonly actions: VoiceActions }) {
  const { view, actions } = props;
  switch (view.kind) {
    case 'recording':
      return <Recording view={view} actions={actions} />;
    case 'preparing':
      return <Preparing />;
    case 'transcribing':
      return <Transcribing limited={view.limited} submitting={view.submitting} />;
    case 'failed':
      return <Failed view={view} actions={actions} />;
    case 'microphone':
      return <Microphone view={view} actions={actions} />;
    case 'review':
      return <Review view={view} actions={actions} />;
    default:
      return null;
  }
}
