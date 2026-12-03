import type { RecordingSnapshot } from './audio-recorder.js';
export function voiceInputTitle(capture: RecordingSnapshot['phase'], busy: boolean, phase: string) {
  if (capture === 'requesting') {
    return '申请麦克风权限';
  }
  if (capture === 'stopping') {
    return '正在结束录音';
  }
  if (capture === 'recording') {
    return '正在录音';
  }
  if (busy) {
    return '正在转写';
  }
  return phase === 'review' ? '审阅转写结果' : '录制任务内容';
}
export function VoiceInputStatus(props: {
  error: string;
  ready: boolean | null;
  capture: RecordingSnapshot;
  seconds: number;
  busy: boolean;
  recording: boolean;
  canRecord: boolean;
}) {
  const { capture, seconds } = props;
  return (
    <>
      {props.error ? <p role="alert">{props.error}</p> : null}
      {props.ready === null ? <p role="status">正在读取转写服务…</p> : null}
      {props.ready === false ? (
        <p role="status">尚未配置转写模型。请在插件配置中指派语音转写模型，您仍可使用键盘输入。</p>
      ) : null}
      {capture.phase === 'requesting' ? <p role="status">请在系统提示中允许使用麦克风。</p> : null}
      {capture.phase === 'recording' ? (
        <p role="status">
          已录音 {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')} · 最长 5 分钟
        </p>
      ) : null}
      {capture.phase === 'stopping' ? <p role="status">正在结束录音…</p> : null}
      {props.busy && !props.recording ? (
        <p role="status">正在识别音频，完成后可审阅编辑。麦克风已释放。</p>
      ) : null}
      {!props.canRecord && !props.busy ? (
        <p role="status">当前环境不支持录音。请选择音频文件，或使用键盘输入。</p>
      ) : null}
    </>
  );
}
