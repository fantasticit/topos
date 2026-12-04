import { useEffect, useRef, useState } from 'react';
import { Button, Input, Popover, Tooltip, Upload } from 'antd';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { ArrowUp, LoaderCircle, Mic, Square, X } from '@topos/ui/icons.js';
import { useVoiceComposer } from './use-voice-composer.js';
import './voice-input.css';

/** 原位动作只由插件绘制，编辑与发送交还公开输入契约。 */
export function VoiceTranscription({ client }: { client: PluginSurfaceClient }) {
  const voice = useVoiceComposer(client);
  const [consent, setConsent] = useState(false);
  const [notice, setNotice] = useState(false);
  const mic = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const previous = useRef(false);
  const stop = (submit: boolean) => {
    voice.stop(submit);
    cancel.current?.focus();
  };
  useEffect(() => {
    if (voice.active) {
      cancel.current?.focus();
    } else if (previous.current && voice.state.phase !== 'applied') {
      mic.current?.focus();
    }
    previous.current = voice.active;
  }, [voice.active, voice.state.phase]);
  const chooseFile = (
    <Upload
      accept="audio/wav,audio/mpeg,audio/mp4,audio/webm,audio/ogg"
      showUploadList={false}
      disabled={voice.ready !== true}
      beforeUpload={(file) => {
        setConsent(true);
        setNotice(false);
        void voice.start(file);
        return false;
      }}
    >
      <Button size="small" disabled={voice.ready !== true}>
        {consent ? '选择音频文件' : '允许并选择音频文件'}
      </Button>
    </Upload>
  );
  if (!voice.active) {
    return (
      <Popover
        trigger="click"
        open={notice}
        onOpenChange={(open) => {
          if (!open || !consent || voice.ready !== true || !voice.canRecord) {
            setNotice(open);
          }
        }}
        content={
          <div className="voice-composer-notice">
            <p>
              {voice.ready === false
                ? '请在设置中的语音输入配置转写模型。'
                : '音频将发送至当前配置的转写服务。'}
            </p>
            {voice.error ? <p role="alert">{voice.error}</p> : null}
            <Button
              size="small"
              disabled={voice.ready !== true || !voice.canRecord}
              onClick={() => {
                setConsent(true);
                setNotice(false);
                void voice.start();
              }}
            >
              {consent ? '开始录音' : '允许并开始录音'}
            </Button>
            {chooseFile}
          </div>
        }
      >
        <Tooltip title="语音输入">
          <Button
            ref={mic}
            type="text"
            shape="circle"
            aria-label="语音输入"
            icon={<Mic size={18} />}
            onClick={() => {
              if (consent && voice.ready && voice.canRecord) {
                setNotice(false);
                void voice.start();
              } else {
                setNotice(true);
              }
            }}
          />
        </Tooltip>
      </Popover>
    );
  }
  const failed = voice.state.phase === 'failed' || voice.state.phase === 'review';
  let label = voice.submitting ? '正在转写，完成后发送' : '正在转写';
  let actionLabel = voice.recording ? '转写并发送任务' : '正在处理音频';
  if (voice.preparing) {
    label = '正在请求麦克风权限';
  }
  if (failed) {
    label = '语音输入未完成';
    actionLabel = label;
  }
  if (voice.recording) {
    label = `正在录音 ${Math.floor(voice.seconds / 60)}:${String(voice.seconds % 60).padStart(2, '0')}`;
  }
  return (
    <section
      className="voice-composer"
      aria-label="语音输入"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          voice.cancel();
        }
      }}
    >
      <div className="voice-composer-bar">
        <Tooltip title="取消本次语音输入">
          <Button
            ref={cancel}
            shape="circle"
            aria-label="取消语音输入"
            icon={<X size={18} />}
            onClick={voice.cancel}
          />
        </Tooltip>
        <div className="voice-composer-wave" aria-hidden="true">
          {voice.levels.map((level, i) => (
            <i key={i} style={{ height: `${2 + level * 26}px` }} />
          ))}
        </div>
        <span className="voice-composer-status" role={voice.recording ? 'timer' : 'status'}>
          {label}
        </span>
        {voice.recording ? (
          <Tooltip title="结束录音并转写到输入框">
            <Button
              shape="circle"
              aria-label="结束录音并转写到输入框"
              icon={<Square size={14} fill="currentColor" />}
              onClick={() => stop(false)}
            />
          </Tooltip>
        ) : null}
        <Tooltip title={actionLabel}>
          <Button
            shape="circle"
            type="primary"
            aria-label={actionLabel}
            disabled={!voice.recording}
            icon={
              voice.recording || failed ? (
                <ArrowUp size={19} />
              ) : (
                <LoaderCircle size={17} className="voice-composer-loading" />
              )
            }
            onClick={() => stop(true)}
          />
        </Tooltip>
      </div>
      {failed ? (
        <div className="voice-composer-recovery">
          <p role="alert">{voice.error}</p>
          {voice.state.text ? (
            <Input.TextArea
              aria-label="保留的转写文字，可选择复制"
              readOnly
              value={voice.state.text}
              autoSize={{ minRows: 2, maxRows: 6 }}
            />
          ) : null}
          {voice.canRetry ? (
            <Button
              onClick={() => {
                void voice.retry();
              }}
            >
              重试转写到输入框
            </Button>
          ) : null}
          <Button onClick={voice.cancel}>返回原草稿</Button>
          {chooseFile}
        </div>
      ) : null}
    </section>
  );
}
