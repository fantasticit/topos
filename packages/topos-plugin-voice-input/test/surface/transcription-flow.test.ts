import { expect, it, vi } from 'vitest';
import { createTranscriptionFlow } from '@/surface/transcription-flow.js';

const audio = { audioBase64: 'AQID', mediaType: 'audio/wav', language: 'auto' };
const ticket = { draftId: 'draft', revision: 4, capture: 1, from: 0, to: 0 };
function fixture() {
  const call = vi.fn(async (method: string) =>
    method === 'composer.captureInput' ? { ticket } : { accepted: true },
  );
  const callControl = vi.fn(async (): Promise<Record<string, unknown>> => ({
    state: 'completed',
    text: '会议结论',
    source: '来源甲',
  }));
  const flow = createTranscriptionFlow({ call, callControl }, () => 'request');
  return { call, callControl, flow };
}
const apply = { finish: () => 'apply' as const };
it('转写成功后用原草稿凭证插入一次，不发送任务', async () => {
  const { flow, call, callControl } = fixture();
  await flow.start(async () => audio, apply);
  expect(callControl).toHaveBeenCalledWith('voice-input.transcription.start', {
    ...audio,
    id: 'request',
  });
  expect(call).toHaveBeenLastCalledWith('composer.applyInput', { ticket, text: '会议结论' });
  expect(call).not.toHaveBeenCalledWith('composer.submitInput', expect.anything());
  expect(call.mock.calls).toHaveLength(2);
  expect(flow.read()).toMatchObject({ phase: 'applied', source: '来源甲' });
});
it('来源未完成转写：失败态带来源与原文，可区分于没听到内容', async () => {
  const { flow, call, callControl } = fixture();
  callControl.mockResolvedValueOnce({
    state: 'failed',
    reason: 'VOICE_HTTP_429',
    source: '来源甲',
    detail: 'HTTP 429 quota',
  });
  await flow.start(async () => audio);
  expect(flow.read()).toMatchObject({
    phase: 'failed',
    failure: 'service',
    source: '来源甲',
    detail: 'HTTP 429 quota',
  });
  expect(call).not.toHaveBeenCalledWith('composer.applyInput', expect.anything());
  callControl.mockResolvedValueOnce({ state: 'completed', text: '  ' });
  await flow.start(async () => audio);
  expect(flow.read()).toMatchObject({ phase: 'failed', failure: 'empty' });
  expect(call).not.toHaveBeenCalledWith('composer.applyInput', expect.anything());
});
it('控制调用抛错也落到来源失败，同一段录音可再次转写', async () => {
  const { flow, callControl } = fixture();
  callControl.mockRejectedValueOnce(new Error('offline'));
  await flow.start(async () => audio);
  expect(flow.read()).toMatchObject({ phase: 'failed', failure: 'service' });
  await flow.start(async () => audio, apply);
  expect(flow.read().phase).toBe('applied');
});
it('无有效转写结果时保留失败态，不回填也不发送空任务', async () => {
  const { flow, call, callControl } = fixture();
  callControl.mockResolvedValueOnce({ state: 'completed', text: '  ' });
  await flow.start(async () => audio, { finish: () => 'submit' });
  expect(flow.read().phase).toBe('failed');
  expect(call).toHaveBeenCalledTimes(1);
  expect(call).not.toHaveBeenCalledWith('composer.submitInput', expect.anything());
  expect(call).not.toHaveBeenCalledWith('composer.applyInput', expect.anything());
});
it('停止路径转写后直接回填，快捷路径转写后仅提交原凭证一次', async () => {
  for (const finish of ['apply', 'submit'] as const) {
    const { flow, call } = fixture();
    await flow.start(async () => audio, { finish: () => finish });
    expect(call).toHaveBeenLastCalledWith(
      finish === 'submit' ? 'composer.submitInput' : 'composer.applyInput',
      { ticket, text: '会议结论' },
    );
    expect(call.mock.calls).toHaveLength(2);
    expect(flow.read().phase).toBe('applied');
  }
});
it('快捷转写被取消后不得调用发送入口', async () => {
  const { flow, call, callControl } = fixture();
  let finish!: (value: { state: string; text: string }) => void;
  callControl.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const pending = flow.start(async () => audio, { finish: () => 'submit' });
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  await flow.cancel();
  finish({ state: 'completed', text: '迟到文字' });
  await pending;
  expect(call).not.toHaveBeenCalledWith('composer.submitInput', expect.anything());
  expect(flow.read().phase).toBe('cancelled');
});
it('转写后先审阅，确认才使用原始草稿凭证回填，不发送任务', async () => {
  const { flow, call } = fixture();
  await flow.start(async () => audio);
  expect(call).toHaveBeenCalledTimes(1);
  expect(flow.read()).toMatchObject({ phase: 'review', text: '会议结论' });
  await flow.apply('会议结论');
  expect(call).toHaveBeenLastCalledWith('composer.applyInput', { ticket, text: '会议结论' });
  expect(call).not.toHaveBeenCalledWith('composer.submitInput', expect.anything());
  expect(flow.read().phase).toBe('applied');
});
it('同一次审阅正在回填时，重复确认不会再次提交', async () => {
  const { flow, call } = fixture();
  await flow.start(async () => audio);
  let accept!: (value: { accepted: boolean }) => void;
  call.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        accept = resolve;
      }),
  );
  const first = flow.apply('会议结论');
  const second = flow.apply('会议结论');
  accept({ accepted: true });
  await Promise.all([first, second]);
  expect(call.mock.calls.filter(([method]) => method === 'composer.applyInput')).toHaveLength(1);
});
it('准备期间取消，不上传迟到的文件', async () => {
  const { flow, callControl } = fixture();
  let resolve!: (value: typeof audio) => void;
  const pending = flow.start(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  await vi.waitFor(() => expect(resolve).toBeTypeOf('function'));
  await flow.cancel();
  resolve(audio);
  await pending;
  expect(callControl).not.toHaveBeenCalledWith(
    'voice-input.transcription.start',
    expect.anything(),
  );
  expect(flow.read().phase).toBe('cancelled');
});
it('取消转写后忽略供应方迟到结果，也不插入', async () => {
  const { flow, call, callControl } = fixture();
  let finish!: (value: { state: string; text: string }) => void;
  callControl.mockImplementationOnce(
    () =>
      new Promise((done) => {
        finish = done;
      }),
  );
  const pending = flow.start(async () => audio);
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  await flow.cancel();
  finish({ state: 'completed', text: '迟到结果' });
  await pending;
  expect(flow.read()).toMatchObject({ phase: 'cancelled', text: '' });
  expect(callControl).toHaveBeenLastCalledWith('voice-input.transcription.cancel', {
    id: 'request',
  });
  expect(call).not.toHaveBeenCalledWith('composer.applyInput', expect.anything());
});
it('草稿发生变化时保留转写文字，不能误插入另一任务', async () => {
  const { flow, call } = fixture();
  call.mockImplementation(async (method: string) =>
    method === 'composer.captureInput' ? { ticket } : { accepted: false },
  );
  await flow.start(async () => audio, apply);
  expect(flow.read()).toMatchObject({ phase: 'review', text: '会议结论' });
  expect(call).toHaveBeenCalledTimes(2);
});
it('获取草稿目标期间取消，不得继续申请麦克风或上传音频', async () => {
  const { flow, call, callControl } = fixture();
  let capture!: (value: { ticket: typeof ticket }) => void;
  call.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        capture = resolve;
      }),
  );
  const loadAudio = vi.fn(async () => audio);
  const pending = flow.start(loadAudio);
  await flow.cancel();
  capture({ ticket });
  await pending;
  expect(loadAudio).not.toHaveBeenCalled();
  expect(callControl).not.toHaveBeenCalled();
});
