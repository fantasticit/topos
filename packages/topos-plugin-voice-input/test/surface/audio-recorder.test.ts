import { expect, it, vi } from 'vitest';
import {
  createAudioRecorder,
  MAX_RECORDING_MS,
  type AudioRecorderEnvironment,
} from '@/surface/audio-recorder.js';

it('达到时长上限自动结束并交出录音，标记为上限结束；手动结束不带标记', async () => {
  vi.useFakeTimers();
  try {
    const { capture, recorder, finish, track } = fixture();
    const pending = capture.record();
    await vi.advanceTimersByTimeAsync(0);
    expect(recorder.start).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(MAX_RECORDING_MS - 1);
    expect(recorder.stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(recorder.stop).toHaveBeenCalledTimes(1);
    finish();
    expect(await (await pending).text()).toBe('recorded');
    expect(capture.read()).toMatchObject({ phase: 'finished', limited: true });
    expect(track.stop).toHaveBeenCalledTimes(1);
    const again = capture.record();
    await vi.advanceTimersByTimeAsync(0);
    expect(recorder.start).toHaveBeenCalledTimes(2);
    capture.stop();
    finish();
    await again;
    expect(capture.read()).toMatchObject({ phase: 'finished', limited: false });
  } finally {
    vi.useRealTimers();
  }
});

function fixture() {
  const track = { stop: vi.fn() };
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  const recorder = {
    state: 'inactive',
    mimeType: 'audio/webm;codecs=opus',
    ondataavailable: null,
    onstop: null,
    onerror: null,
    start: vi.fn(() => {
      Object.assign(recorder, { state: 'recording' });
    }),
    stop: vi.fn(() => {
      Object.assign(recorder, { state: 'inactive' });
    }),
  } as unknown as MediaRecorder;
  const environment: AudioRecorderEnvironment = {
    getUserMedia: vi.fn().mockResolvedValue(stream),
    createRecorder: vi.fn(() => recorder),
    supportsMime: (type) => type.startsWith('audio/webm'),
  };
  const capture = createAudioRecorder(environment);
  const finish = (data = new Blob(['recorded'], { type: recorder.mimeType })) => {
    recorder.ondataavailable?.({ data } as BlobEvent);
    recorder.onstop?.(new Event('stop'));
  };
  return { capture, track, recorder, environment, stream, finish };
}
it('仅主动启动后申请设备；停止后返回音频并释放所有轨道', async () => {
  const { capture, track, recorder, environment, finish } = fixture();
  expect(environment.getUserMedia).not.toHaveBeenCalled();
  const pending = capture.record();
  await vi.waitFor(() => expect(recorder.start).toHaveBeenCalled());
  capture.stop();
  finish();
  const blob = await pending;
  expect(await blob.text()).toBe('recorded');
  expect(blob.type).toBe('audio/webm');
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(capture.read().phase).toBe('finished');
});
it('权限对话框期间取消，迟到设备必须释放且不得启动录音', async () => {
  const { capture, track, recorder, environment, stream } = fixture();
  let grant!: (value: MediaStream) => void;
  vi.mocked(environment.getUserMedia).mockImplementation(
    () =>
      new Promise((done) => {
        grant = done;
      }),
  );
  const pending = capture.record();
  const rejection = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  capture.cancel();
  grant(stream);
  await rejection;
  await vi.waitFor(() => expect(track.stop).toHaveBeenCalled());
  expect(recorder.start).not.toHaveBeenCalled();
  expect(capture.read().phase).toBe('idle');
});
it('录音中取消不产生可转写结果且释放设备', async () => {
  const { capture, track, recorder } = fixture();
  const pending = capture.record();
  const rejection = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await vi.waitFor(() => expect(recorder.start).toHaveBeenCalled());
  capture.cancel();
  await rejection;
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(recorder.stop).toHaveBeenCalledTimes(1);
});
it('空录音和录音设备错误都不能变成可发送文字', async () => {
  const { capture, track, recorder, finish } = fixture();
  const pending = capture.record();
  const rejection = expect(pending).rejects.toMatchObject({ message: 'VOICE_AUDIO_EMPTY' });
  await vi.waitFor(() => expect(recorder.start).toHaveBeenCalled());
  capture.stop();
  finish(new Blob([]));
  await rejection;
  expect(track.stop).toHaveBeenCalledTimes(1);
});
it('超过音频上限立即终止且不返回截断音频', async () => {
  const { capture, track, recorder, finish } = fixture();
  const pending = capture.record();
  const rejection = expect(pending).rejects.toMatchObject({ message: 'VOICE_AUDIO_TOO_LARGE' });
  await vi.waitFor(() => expect(recorder.start).toHaveBeenCalled());
  finish(new Blob([new Uint8Array(16 * 1024 * 1024 + 1)]));
  await rejection;
  expect(track.stop).toHaveBeenCalledTimes(1);
});
it('设备拒绝或编码启动失败时保留失败状态并释放已取得的设备', async () => {
  const { capture, track, recorder } = fixture();
  vi.mocked(recorder.start).mockImplementation(() => {
    throw new Error('ENCODER_FAILED');
  });
  await expect(capture.record()).rejects.toThrow('ENCODER_FAILED');
  expect(capture.read().phase).toBe('failed');
  expect(track.stop).toHaveBeenCalledTimes(1);
});
it('设备报告错误后释放音轨，不将已录片段作为成功结果', async () => {
  const { capture, recorder, track } = fixture();
  const pending = capture.record();
  const rejection = expect(pending).rejects.toThrow('VOICE_RECORDING_FAILED');
  await vi.waitFor(() => expect(recorder.start).toHaveBeenCalled());
  recorder.onerror?.({ type: 'error' } as ErrorEvent);
  await rejection;
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(capture.read().phase).toBe('failed');
});
