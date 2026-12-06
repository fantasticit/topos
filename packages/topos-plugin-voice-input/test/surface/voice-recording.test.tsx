// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { VoiceTranscription } from '@/surface/VoiceComposerInput.js';

class Recorder {
  static isTypeSupported(type: string) {
    return type.startsWith('audio/webm');
  }
  state = 'inactive';
  mimeType = 'audio/webm;codecs=opus';
  ondataavailable?: (event: { data: Blob }) => void;
  onstop?: () => void;
  onerror?: () => void;
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['recorded']) });
    this.onstop?.();
  }
}
beforeEach(() => {
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('MediaRecorder', Recorder);
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function fixture(readiness = { ready: true }) {
  const track = { stop: vi.fn() };
  const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [track] });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  const ticket = { draftId: 'original', revision: 2, capture: 1, from: 0, to: 0 };
  const call = vi.fn(async (method: string) =>
    method === 'composer.captureInput' ? { ticket } : { accepted: true },
  );
  const callControl = vi.fn(async (method: string) => {
    if (method === 'voice-input.readiness') {
      return { transcriptionReady: readiness.ready };
    }
    if (method === 'voice-input.settings.read') {
      return { value: { language: 'zh-CN' } };
    }
    return { state: 'completed', text: '识别出的任务' };
  });
  let visibility!: (visible: boolean) => void;
  const onVisibility = (listener: typeof visibility) => {
    visibility = listener;
    return () => undefined;
  };
  const client = {
    call,
    callControl,
    onVisibility,
    report: vi.fn().mockResolvedValue(undefined),
  } as unknown as PluginSurfaceClient;
  const view = render(<VoiceTranscription client={client} />);
  return {
    view,
    track,
    getUserMedia,
    call,
    callControl,
    ticket,
    visibility: (value: boolean) => visibility(value),
  };
}
async function begin(view: ReturnType<typeof render>) {
  fireEvent.click(view.getByRole('button', { name: '语音输入' }));
  const start = await view.findByRole('button', { name: '允许并开始录音' });
  await waitFor(() => expect((start as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(start);
  return view.findByRole('button', { name: '结束录音并转写到输入框' });
}
it('停止按钮释放设备并回填原凭证，不调用发送；箭头只调用凭证发送一次', async () => {
  for (const submit of [false, true]) {
    const { view, track, getUserMedia, call, callControl, ticket } = fixture();
    await waitFor(() => expect(callControl).toHaveBeenCalledTimes(2));
    expect(getUserMedia).not.toHaveBeenCalled();
    await begin(view);
    expect(
      callControl.mock.calls.filter(([method]) => method === 'voice-input.transcription.start'),
    ).toHaveLength(0);
    fireEvent.click(
      view.getByRole('button', { name: submit ? '转写并发送任务' : '结束录音并转写到输入框' }),
    );
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(submit ? 'composer.submitInput' : 'composer.applyInput', {
        ticket,
        text: '识别出的任务',
      }),
    );
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(callControl).toHaveBeenCalledWith(
      'voice-input.transcription.start',
      expect.objectContaining({
        mediaType: 'audio/webm',
        language: 'zh-CN',
        audioBase64: btoa('recorded'),
      }),
    );
    expect(call.mock.calls.filter(([method]) => method === 'composer.submitInput')).toHaveLength(
      submit ? 1 : 0,
    );
    cleanup();
  }
});
it('隐藏或切换任务时停止录音，不上传取消的内容', async () => {
  const { view, track, callControl, visibility, call } = fixture();
  await waitFor(() => expect(callControl).toHaveBeenCalledTimes(2));
  await begin(view);
  await act(async () => visibility(false));
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(
    callControl.mock.calls.filter(([method]) => method === 'voice-input.transcription.start'),
  ).toHaveLength(0);
  expect(call).toHaveBeenCalledWith('composer.presentInput', { active: false });
});
it('卸载期间取消授权，迟到的音轨被释放且不转写', async () => {
  const { view, getUserMedia, track, callControl } = fixture();
  let grant!: (stream: { getTracks(): unknown[] }) => void;
  getUserMedia.mockImplementation(
    () =>
      new Promise((resolve) => {
        grant = resolve;
      }),
  );
  await waitFor(() => expect(callControl).toHaveBeenCalledTimes(2));
  fireEvent.click(view.getByRole('button', { name: '语音输入' }));
  const start = await view.findByRole('button', { name: '允许并开始录音' });
  await waitFor(() => expect((start as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(start);
  await waitFor(() => expect(grant).toBeTypeOf('function'));
  view.unmount();
  grant({ getTracks: () => [track] });
  await waitFor(() => expect(track.stop).toHaveBeenCalledTimes(1));
  expect(
    callControl.mock.calls.filter(([method]) => method === 'voice-input.transcription.start'),
  ).toHaveLength(0);
});
it('快捷发送转写失败后重试只回填，不恢复旧发送意图', async () => {
  const { view, call, callControl, ticket } = fixture();
  await waitFor(() => expect(callControl).toHaveBeenCalledTimes(2));
  await begin(view);
  callControl.mockRejectedValueOnce(new Error('provider unavailable'));
  fireEvent.click(view.getByRole('button', { name: '转写并发送任务' }));
  fireEvent.click(await view.findByRole('button', { name: '重试转写到输入框' }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('composer.applyInput', { ticket, text: '识别出的任务' }),
  );
  expect(call).not.toHaveBeenCalledWith('composer.submitInput', expect.anything());
});
it('取消转写撤销快捷发送意图，迟到结果不再提交', async () => {
  const { view, call, callControl } = fixture();
  await waitFor(() => expect(callControl).toHaveBeenCalledTimes(2));
  await begin(view);
  let resolve!: (v: { state: string; text: string }) => void;
  callControl.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  fireEvent.click(view.getByRole('button', { name: '转写并发送任务' }));
  await waitFor(() => expect(resolve).toBeTypeOf('function'));
  fireEvent.keyDown(view.getByRole('button', { name: '取消语音输入' }), { key: 'Escape' });
  await act(async () => {
    resolve({ state: 'completed', text: '迟到结果' });
  });
  expect(call).not.toHaveBeenCalledWith('composer.submitInput', expect.anything());
});
it('键盘停止或快捷发送后，原按钮失去可聚焦性仍能用 Escape 撤销迟到结果', async () => {
  for (const submit of [false, true]) {
    const { view, call, callControl } = fixture();
    await waitFor(() => expect(callControl).toHaveBeenCalledTimes(2));
    await begin(view);
    let resolve!: (v: { state: string; text: string }) => void;
    callControl.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const action = view.getByRole('button', {
      name: submit ? '转写并发送任务' : '结束录音并转写到输入框',
    }) as HTMLButtonElement;
    action.focus();
    fireEvent.click(action);
    await waitFor(() => expect(resolve).toBeTypeOf('function'));
    // 模拟原生 WebKit：被禁用或移除的已聚焦按钮退出焦点，不替用户跳到取消。
    if (document.activeElement === action && (action.disabled || !action.isConnected)) {
      action.blur();
    }
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await act(async () => {
      resolve({ state: 'completed', text: '迟到结果' });
    });
    expect(call).not.toHaveBeenCalledWith('composer.submitInput', expect.anything());
    expect(call).not.toHaveBeenCalledWith('composer.applyInput', expect.anything());
    view.unmount();
  }
});

it('已打开的输入框在绑定转写模型后重新读取配置再申请录音', async () => {
  const readiness = { ready: false };
  const { view, callControl, getUserMedia } = fixture(readiness);
  await waitFor(() => expect(callControl).toHaveBeenCalledTimes(2));
  readiness.ready = true;
  fireEvent.click(view.getByRole('button', { name: '语音输入' }));
  const begin = await view.findByRole('button', { name: '允许并开始录音' });
  await waitFor(() => expect((begin as HTMLButtonElement).disabled).toBe(false));
  expect(getUserMedia).not.toHaveBeenCalled();
  fireEvent.click(begin);
  await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1));
});

it('等待重新读取配置时隐藏输入框，迟到结果不能重新启动录音', async () => {
  const { view, callControl, getUserMedia, visibility } = fixture();
  await waitFor(() => expect(callControl).toHaveBeenCalledTimes(2));
  await begin(view);
  fireEvent.click(view.getByRole('button', { name: '取消语音输入' }));
  let resolve!: (value: { transcriptionReady: boolean }) => void;
  callControl.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  fireEvent.click(view.getByRole('button', { name: '语音输入' }));
  await waitFor(() => expect(resolve).toBeTypeOf('function'));
  await act(async () => {
    visibility(false);
    resolve({ transcriptionReady: true });
  });
  expect(getUserMedia).toHaveBeenCalledTimes(1);
});
