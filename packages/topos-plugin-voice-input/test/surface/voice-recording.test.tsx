// @vitest-environment jsdom
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { ConfigProvider } from 'antd';
import { SURFACE_BUTTON_CONFIG } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { VoiceTranscription } from '@/surface/VoiceComposerInput.js';
import { MAX_RECORDING_MS } from '@/surface/audio-recorder.js';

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

type Job = Record<string, unknown>;
function fixture(options: { source?: string; jobs?: Job[] } = {}) {
  const track = { stop: vi.fn() };
  const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [track] });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  const ticket = { draftId: 'original', revision: 2, capture: 1, from: 0, to: 0 };
  const call = vi.fn(async (method: string, _params?: unknown) => {
    if (method === 'composer.captureInput') {
      return { ticket };
    }
    if (method === 'navigation.targets') {
      return { targets: { configureModel: 'handle:models' } };
    }
    return { accepted: true };
  });
  const jobs = [...(options.jobs ?? [])];
  const callControl = vi.fn(async (method: string, _params?: unknown) => {
    if (method === 'voice-input.readiness') {
      return options.source === undefined
        ? { transcriptionReady: false }
        : { transcriptionReady: true, source: options.source };
    }
    if (method === 'voice-input.settings.read') {
      return { value: { language: 'zh-CN' } };
    }
    if (method === 'voice-input.transcription.start') {
      return jobs.shift() ?? { state: 'completed', text: '识别出的任务', source: options.source };
    }
    return {};
  });
  let visibility!: (visible: boolean) => void;
  const client = {
    call,
    callControl,
    onVisibility: (listener: typeof visibility) => {
      visibility = listener;
      return () => undefined;
    },
    report: vi.fn().mockResolvedValue(undefined),
  } as unknown as PluginSurfaceClient;
  // 与嵌入挂载同一套按钮配置（embedded.tsx）：两字按钮名不插空格。
  const view = render(
    <ConfigProvider button={SURFACE_BUTTON_CONFIG}>
      <VoiceTranscription client={client} />
    </ConfigProvider>,
  );
  const state = (name: string) =>
    view.container.ownerDocument.querySelector(`[data-voice-state="${name}"]`);
  return {
    view,
    track,
    getUserMedia,
    call,
    callControl,
    ticket,
    state,
    visibility: (value: boolean) => visibility(value),
  };
}
const transcriptionStarts = (callControl: ReturnType<typeof fixture>['callControl']) =>
  callControl.mock.calls.filter(([method]) => method === 'voice-input.transcription.start');

async function startRecording(f: ReturnType<typeof fixture>) {
  fireEvent.click(f.view.getByRole('button', { name: '语音输入' }));
  await waitFor(() => expect(f.state('recording')).not.toBeNull());
}

it('没有可转写来源：点麦克风只弹指引，不申请麦克风也不占用输入框；Esc 关闭并回到按钮', async () => {
  const f = fixture();
  const mic = f.view.getByRole('button', { name: '语音输入' });
  fireEvent.click(mic);
  await waitFor(() => expect(f.state('unavailable')).not.toBeNull());
  expect(f.getUserMedia).not.toHaveBeenCalled();
  expect(f.call).not.toHaveBeenCalledWith('composer.presentInput', expect.anything());
  fireEvent.keyDown(f.state('unavailable')!, { key: 'Escape' });
  await waitFor(() => expect(document.activeElement).toBe(mic));
});

it('没有可转写来源时「打开模型设置」跳到平台给的模型设置句柄', async () => {
  const f = fixture();
  await waitFor(() => expect(f.call).toHaveBeenCalledWith('navigation.targets'));
  fireEvent.click(f.view.getByRole('button', { name: '语音输入' }));
  await waitFor(() => expect(f.state('unavailable')).not.toBeNull());
  fireEvent.click(f.view.getByRole('button', { name: '打开模型设置' }));
  expect(f.call).toHaveBeenCalledWith('navigation.open', { handle: 'handle:models' });
});

it('录音中标明由哪个来源转写；完成后把转写插入原草稿凭证，不发送', async () => {
  const f = fixture({ source: '来源甲' });
  await startRecording(f);
  expect(
    f.state('recording')!.querySelector('[data-voice-source]')?.getAttribute('data-voice-source'),
  ).toBe('来源甲');
  fireEvent.click(f.view.getByRole('button', { name: '完成' }));
  await waitFor(() =>
    expect(f.call).toHaveBeenCalledWith('composer.applyInput', {
      ticket: f.ticket,
      text: '识别出的任务',
    }),
  );
  expect(f.track.stop).toHaveBeenCalledTimes(1);
  expect(transcriptionStarts(f.callControl)[0]![1]).toMatchObject({
    mediaType: 'audio/webm',
    language: 'zh-CN',
    audioBase64: btoa('recorded'),
  });
  expect(f.call).not.toHaveBeenCalledWith('composer.submitInput', expect.anything());
  await waitFor(() =>
    expect(f.call).toHaveBeenLastCalledWith('composer.presentInput', { active: false }),
  );
});

it('转写失败保留录音：显示来源与原文，重试用同一段录音并插入', async () => {
  const f = fixture({
    source: '来源甲',
    jobs: [
      { state: 'failed', reason: 'VOICE_HTTP_429', source: '来源甲', detail: 'HTTP 429 quota' },
    ],
  });
  await startRecording(f);
  fireEvent.click(f.view.getByRole('button', { name: '完成' }));
  await waitFor(() => expect(f.state('failed')).not.toBeNull());
  expect(
    f.state('failed')!.querySelector('[data-voice-source]')?.getAttribute('data-voice-source'),
  ).toBe('来源甲');
  expect(f.view.container.querySelector('pre')).toBeNull();
  fireEvent.click(f.view.getByRole('button', { name: /查看原始信息/ }));
  expect(f.view.container.querySelector('pre')?.textContent).toBe('HTTP 429 quota');
  fireEvent.keyDown(f.state('failed')!, { key: 'Escape' });
  expect(f.state('failed')).not.toBeNull();
  fireEvent.click(f.view.getByRole('button', { name: '重试' }));
  await waitFor(() =>
    expect(f.call).toHaveBeenCalledWith('composer.applyInput', {
      ticket: f.ticket,
      text: '识别出的任务',
    }),
  );
  const [first, second] = transcriptionStarts(f.callControl);
  expect((second![1] as Job).audioBase64).toBe((first![1] as Job).audioBase64);
  expect(f.getUserMedia).toHaveBeenCalledTimes(1);
});

it('放弃录音关闭替换区且不再转写', async () => {
  const f = fixture({ source: '来源甲', jobs: [{ state: 'failed', source: '来源甲' }] });
  await startRecording(f);
  fireEvent.click(f.view.getByRole('button', { name: '完成' }));
  await waitFor(() => expect(f.state('failed')).not.toBeNull());
  fireEvent.click(f.view.getByRole('button', { name: '放弃录音' }));
  await waitFor(() => expect(f.state('failed')).toBeNull());
  expect(transcriptionStarts(f.callControl)).toHaveLength(1);
  expect(f.call).toHaveBeenLastCalledWith('composer.presentInput', { active: false });
});

it('麦克风权限被拒：进入权限屏并可打开系统设置，不上传任何内容', async () => {
  const f = fixture({ source: '来源甲' });
  f.getUserMedia.mockRejectedValueOnce(
    Object.assign(new Error('denied'), { name: 'NotAllowedError' }),
  );
  fireEvent.click(f.view.getByRole('button', { name: '语音输入' }));
  await waitFor(() => expect(f.state('microphone')).not.toBeNull());
  fireEvent.click(f.view.getByRole('button', { name: '打开系统设置' }));
  expect(f.call).toHaveBeenCalledWith('system.openSettings', { section: 'microphone' });
  expect(transcriptionStarts(f.callControl)).toHaveLength(0);
});

it('录音中 Esc 取消：释放设备、不上传；隐藏时同样取消', async () => {
  for (const by of ['escape', 'hidden'] as const) {
    const f = fixture({ source: '来源甲' });
    await startRecording(f);
    if (by === 'escape') {
      fireEvent.keyDown(f.view.getByRole('button', { name: '完成' }), { key: 'Escape' });
    } else {
      await act(async () => f.visibility(false));
    }
    await waitFor(() => expect(f.track.stop).toHaveBeenCalledTimes(1));
    expect(transcriptionStarts(f.callControl)).toHaveLength(0);
    expect(f.call).toHaveBeenCalledWith('composer.presentInput', { active: false });
    cleanup();
  }
});

it('录音到时长上限自动结束并开始转写，转写中给出上限提示；手动完成不提示', async () => {
  const timers = vi.spyOn(globalThis, 'setTimeout');
  const f = fixture({ source: '来源甲' });
  let resolve!: (value: Job) => void;
  f.callControl.mockImplementation(async (method: string) => {
    if (method === 'voice-input.readiness') {
      return { transcriptionReady: true, source: '来源甲' };
    }
    if (method === 'voice-input.settings.read') {
      return { value: { language: 'auto' } };
    }
    if (method === 'voice-input.transcription.start') {
      return new Promise<Job>((done) => {
        resolve = done;
      });
    }
    return {};
  });
  await startRecording(f);
  const limit = timers.mock.calls.find(([, delay]) => delay === MAX_RECORDING_MS);
  expect(limit).toBeDefined();
  await act(async () => {
    (limit![0] as () => void)();
  });
  await waitFor(() => expect(resolve).toBeTypeOf('function'));
  expect(f.state('transcribing')?.querySelector('[data-voice-limit]')).not.toBeNull();
  await act(async () => {
    resolve({ state: 'completed', text: '长录音', source: '来源甲' });
  });
  expect(f.call).toHaveBeenCalledWith('composer.applyInput', { ticket: f.ticket, text: '长录音' });
  timers.mockRestore();
});

/** 转写请求挂起，返回手动放行的函数。 */
function holdTranscription(f: ReturnType<typeof fixture>) {
  const held: { resolve?: (value: Job) => void } = {};
  f.callControl.mockImplementation(async (method: string) => {
    if (method === 'voice-input.readiness') {
      return { transcriptionReady: true, source: '来源甲' };
    }
    if (method === 'voice-input.settings.read') {
      return { value: { language: 'auto' } };
    }
    if (method === 'voice-input.transcription.start') {
      return new Promise<Job>((done) => {
        held.resolve = done;
      });
    }
    return {};
  });
  return held;
}

it('转写中焦点留在替换区，Esc 撤销后迟到结果不插入也不发送（含快捷发送）', async () => {
  for (const action of ['完成', '转写并发送任务']) {
    const f = fixture({ source: '来源甲' });
    const held = holdTranscription(f);
    await startRecording(f);
    fireEvent.click(f.view.getByRole('button', { name: action }));
    await waitFor(() => expect(held.resolve).toBeTypeOf('function'));
    expect(f.state('transcribing')).toBe(document.activeElement);
    expect(f.state('transcribing')?.querySelector('[data-voice-limit]')).toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await act(async () => {
      held.resolve!({ state: 'completed', text: '迟到结果' });
    });
    expect(f.call).not.toHaveBeenCalledWith('composer.applyInput', expect.anything());
    expect(f.call).not.toHaveBeenCalledWith('composer.submitInput', expect.anything());
    cleanup();
  }
});

it('快捷发送：转写完成后只经原凭证发送一次；「完成」只回填不发送', async () => {
  for (const submit of [false, true]) {
    const f = fixture({ source: '来源甲' });
    await startRecording(f);
    fireEvent.click(f.view.getByRole('button', { name: submit ? '转写并发送任务' : '完成' }));
    await waitFor(() =>
      expect(f.call).toHaveBeenCalledWith(submit ? 'composer.submitInput' : 'composer.applyInput', {
        ticket: f.ticket,
        text: '识别出的任务',
      }),
    );
    expect(f.call.mock.calls.filter(([method]) => method === 'composer.submitInput')).toHaveLength(
      submit ? 1 : 0,
    );
    cleanup();
  }
});

it('快捷发送转写失败后重试只回填，不恢复旧发送意图', async () => {
  const f = fixture({ source: '来源甲', jobs: [{ state: 'failed', source: '来源甲' }] });
  await startRecording(f);
  fireEvent.click(f.view.getByRole('button', { name: '转写并发送任务' }));
  fireEvent.click(await f.view.findByRole('button', { name: '重试' }));
  await waitFor(() =>
    expect(f.call).toHaveBeenCalledWith('composer.applyInput', {
      ticket: f.ticket,
      text: '识别出的任务',
    }),
  );
  expect(f.call).not.toHaveBeenCalledWith('composer.submitInput', expect.anything());
});

it('快捷发送进行中界面标明完成后发送', async () => {
  const f = fixture({ source: '来源甲' });
  const held = holdTranscription(f);
  await startRecording(f);
  fireEvent.click(f.view.getByRole('button', { name: '转写并发送任务' }));
  await waitFor(() => expect(held.resolve).toBeTypeOf('function'));
  expect(f.state('transcribing')?.querySelector('[data-voice-submitting="true"]')).not.toBeNull();
});

function chooseFile(f: ReturnType<typeof fixture>, content: string) {
  const input = f.view.container.ownerDocument.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement;
  // jsdom 的 File 没有 arrayBuffer；用 Node 的实现代替真实 WebView 文件。
  const file = new NodeFile([content], 'memo.wav', { type: 'audio/wav' });
  fireEvent.change(input, { target: { files: [file] } });
}

it('录音中改选音频文件：释放麦克风、不上传录音，转写所选文件并回填', async () => {
  const f = fixture({ source: '来源甲' });
  await startRecording(f);
  chooseFile(f, 'file-audio');
  await waitFor(() =>
    expect(f.call).toHaveBeenCalledWith('composer.applyInput', {
      ticket: f.ticket,
      text: '识别出的任务',
    }),
  );
  expect(f.track.stop).toHaveBeenCalledTimes(1);
  const starts = transcriptionStarts(f.callControl);
  expect(starts).toHaveLength(1);
  expect(starts[0]![1]).toMatchObject({ mediaType: 'audio/wav', audioBase64: btoa('file-audio') });
  expect(f.call).not.toHaveBeenCalledWith('composer.submitInput', expect.anything());
});

it('找不到麦克风时指引改选音频文件，选中即转写', async () => {
  const f = fixture({ source: '来源甲' });
  f.getUserMedia.mockRejectedValueOnce(new DOMException('none', 'NotFoundError'));
  fireEvent.click(f.view.getByRole('button', { name: '语音输入' }));
  await waitFor(() => expect(f.state('microphone')).not.toBeNull());
  chooseFile(f, 'file-audio');
  await waitFor(() =>
    expect(f.call).toHaveBeenCalledWith('composer.applyInput', {
      ticket: f.ticket,
      text: '识别出的任务',
    }),
  );
  expect(transcriptionStarts(f.callControl)).toHaveLength(1);
});

it('卸载期间取消授权，迟到的音轨被释放且不转写', async () => {
  const f = fixture({ source: '来源甲' });
  let grant!: (stream: { getTracks(): unknown[] }) => void;
  f.getUserMedia.mockImplementation(
    () =>
      new Promise((resolve) => {
        grant = resolve;
      }),
  );
  fireEvent.click(f.view.getByRole('button', { name: '语音输入' }));
  await waitFor(() => expect(grant).toBeTypeOf('function'));
  f.view.unmount();
  grant({ getTracks: () => [f.track] });
  await waitFor(() => expect(f.track.stop).toHaveBeenCalledTimes(1));
  expect(transcriptionStarts(f.callControl)).toHaveLength(0);
});
