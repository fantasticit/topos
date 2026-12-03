// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { VoiceTranscription } from '@/surface/VoiceTranscription.js';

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
function fixture() {
  const track = { stop: vi.fn() };
  const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [track] });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  const ticket = { draftId: 'original', revision: 2, capture: 1, from: 0, to: 0 };
  const call = vi.fn(async (method: string) =>
    method === 'composer.captureInput' ? { ticket } : { accepted: true },
  );
  const callControl = vi.fn(async (method: string) => {
    if (method === 'voice-input.readiness') {
      return { transcriptionReady: true };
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
it('真实录音适配进入转写，审阅修改后只回填原任务草稿，最终发送仍由宿主负责', async () => {
  const { view, track, getUserMedia, call, callControl, ticket } = fixture();
  await waitFor(() => expect(callControl).toHaveBeenCalledTimes(2));
  expect(getUserMedia).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole('checkbox'));
  fireEvent.click(view.getByRole('button', { name: '开始录音' }));
  const stop = await view.findByRole('button', { name: '停止并转写' });
  expect(callControl).toHaveBeenCalledTimes(2);
  fireEvent.click(stop);
  const editor = await view.findByRole('textbox');
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(callControl).toHaveBeenCalledWith(
    'voice-input.transcription.start',
    expect.objectContaining({
      mediaType: 'audio/webm',
      language: 'zh-CN',
      audioBase64: btoa('recorded'),
    }),
  );
  fireEvent.change(editor, { target: { value: '审阅并修改后的任务' } });
  fireEvent.click(view.getByRole('button', { name: '填入任务输入框' }));
  await waitFor(() => expect(call).toHaveBeenCalledWith('surface.dismiss'));
  expect(call).toHaveBeenCalledWith('composer.applyInput', { ticket, text: '审阅并修改后的任务' });
  expect(call.mock.calls.map(([method]) => method)).toEqual([
    'composer.captureInput',
    'composer.applyInput',
    'surface.dismiss',
  ]);
});
it('驻留浮层关闭时停止录音，不上传取消的内容', async () => {
  const { view, track, callControl, visibility } = fixture();
  await waitFor(() => expect(callControl).toHaveBeenCalledTimes(2));
  fireEvent.click(view.getByRole('checkbox'));
  fireEvent.click(view.getByRole('button', { name: '开始录音' }));
  await view.findByRole('button', { name: '停止并转写' });
  await act(async () => visibility(false));
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(callControl).toHaveBeenCalledTimes(2);
});
it('组件卸载期间取消授权，迟到的音轨被释放且不转写', async () => {
  const { view, getUserMedia, track, callControl } = fixture();
  let grant!: (stream: { getTracks(): unknown[] }) => void;
  getUserMedia.mockImplementation(
    () =>
      new Promise((resolve) => {
        grant = resolve;
      }),
  );
  await waitFor(() => expect(callControl).toHaveBeenCalledTimes(2));
  fireEvent.click(view.getByRole('checkbox'));
  fireEvent.click(view.getByRole('button', { name: '开始录音' }));
  await waitFor(() => expect(grant).toBeTypeOf('function'));
  view.unmount();
  grant({ getTracks: () => [track] });
  await waitFor(() => expect(track.stop).toHaveBeenCalledTimes(1));
  expect(callControl).toHaveBeenCalledTimes(2);
});

it('切换草稿隐藏后回收迟到授权，驻留界面再次录音只回填新草稿', async () => {
  const { view, getUserMedia, track, callControl, call, ticket, visibility } = fixture();
  let grant!: (stream: { getTracks(): unknown[] }) => void;
  getUserMedia.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        grant = resolve;
      }),
  );
  await waitFor(() => expect(callControl).toHaveBeenCalledTimes(2));
  fireEvent.click(view.getByRole('checkbox'));
  fireEvent.click(view.getByRole('button', { name: '开始录音' }));
  await waitFor(() => expect(grant).toBeTypeOf('function'));
  await act(async () => visibility(false));
  grant({ getTracks: () => [track] });
  await waitFor(() => expect(track.stop).toHaveBeenCalledTimes(1));
  const nextTrack = { stop: vi.fn() };
  const nextTicket = { ...ticket, draftId: 'next' };
  getUserMedia.mockResolvedValue({ getTracks: () => [nextTrack] });
  call.mockImplementation(async (method: string) =>
    method === 'composer.captureInput' ? { ticket: nextTicket } : { accepted: true },
  );
  await act(async () => visibility(true));
  fireEvent.click(view.getByRole('button', { name: '开始录音' }));
  fireEvent.click(await view.findByRole('button', { name: '停止并转写' }));
  await view.findByRole('textbox');
  fireEvent.click(view.getByRole('button', { name: '填入任务输入框' }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('composer.applyInput', {
      ticket: nextTicket,
      text: '识别出的任务',
    }),
  );
  expect(nextTrack.stop).toHaveBeenCalledTimes(1);
  expect(
    callControl.mock.calls.filter(([method]) => method === 'voice-input.transcription.start'),
  ).toHaveLength(1);
});
