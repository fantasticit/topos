import { expect, it } from 'vitest';
import { createGeminiAdapter } from '@/providers/gemini.js';
import { createProviderPresentation } from '@/presentation.js';
import type { ProviderEvent, ProviderTurn } from '@/ports.js';
import { fakeProcess, output } from '@test/fake-process.js';
const profile = {
  id: 'gemini',
  provider: 'gemini' as const,
  name: 'Gemini CLI',
  command: 'gemini',
  enabled: true,
};
const turn = (events: ProviderEvent[], extra: Partial<ProviderTurn> = {}): ProviderTurn => ({
  profile,
  cwd: process.cwd(),
  prompt: 'TASK_FROM_STDIN',
  sessionId: 'saved',
  signal: new AbortController().signal,
  emit: async (e) => {
    events.push(e);
  },
  ...extra,
});
it('精确恢复、正文不重复、工具闭环、用量与重复终态', async () => {
  const events: ProviderEvent[] = [];
  const supervisor = fakeProcess((launch) => {
    output(launch, { type: 'init', session_id: 'saved', model: 'model' });
    output(launch, { type: 'message', role: 'user', content: 'ECHO_ONLY' });
    output(launch, { type: 'message', role: 'assistant', content: 'HEL', delta: true });
    output(launch, { type: 'message', role: 'assistant', content: 'HELLO', delta: false });
    output(launch, { type: 'message', role: 'assistant', content: 'HELLO', delta: false });
    output(launch, {
      type: 'tool_use',
      tool_id: 'write',
      tool_name: 'write_file',
      parameters: { file_path: 'page.html', content: 'BODY' },
    });
    output(launch, { type: 'tool_result', tool_id: 'write', status: 'success', output: 'WRITTEN' });
    output(launch, { type: 'error', severity: 'warning', message: 'WARNING' });
    output(launch, {
      type: 'result',
      status: 'success',
      stats: { input_tokens: 100, output_tokens: 8, cached: 70 },
    });
    output(launch, { type: 'result', status: 'error' });
  });
  const result = await createGeminiAdapter(supervisor, { TOPOS_SECRET: 'PRIVATE' }).run(
    turn(events),
  );
  expect(result).toEqual({
    status: 'completed',
    sessionId: 'saved',
    usage: { inputTokens: 100, outputTokens: 8, cachedInputTokens: 70, cacheWriteInputTokens: 0 },
  });
  expect(supervisor.inputs).toEqual(['TASK_FROM_STDIN']);
  expect(supervisor.launches[0]?.args).toEqual([
    '--output-format',
    'stream-json',
    '--approval-mode',
    'yolo',
    '--skip-trust',
    '--resume',
    'saved',
  ]);
  expect(supervisor.launches[0]?.env).not.toHaveProperty('TOPOS_SECRET');
  expect(
    events
      .filter((e) => e.kind === 'text')
      .map((e) => e.text)
      .join(''),
  ).toBe('HELLO');
  expect(events.filter((e) => e.kind === 'terminal')).toHaveLength(1);
  const mapper = createProviderPresentation('gemini', 'turn');
  const views = events.flatMap((e) => (e.kind === 'observation' ? [mapper.observe(e.data)] : []));
  expect(views.flatMap((v) => v.files)).toEqual(['page.html']);
  expect(views.flatMap((v) => v.events)).toContainEqual(
    expect.objectContaining({ type: 'tool.finished', callId: 'turn:write', status: 'ok' }),
  );
});
it.each(['wrong-session', 'bad-exit', 'error-result', 'missing-result', 'malformed'])(
  '失败保留有效输出：%s',
  async (failure) => {
    const events: ProviderEvent[] = [];
    const supervisor = fakeProcess(
      (launch) => {
        output(launch, {
          type: 'init',
          session_id: failure === 'wrong-session' ? 'other' : 'saved',
        });
        output(launch, { type: 'message', role: 'assistant', content: 'PARTIAL', delta: true });
        if (failure === 'malformed') {
          launch.stdout(new TextEncoder().encode('broken JSON\n'));
        } else if (failure !== 'missing-result') {
          output(launch, {
            type: 'result',
            status: failure === 'error-result' ? 'error' : 'success',
            error: failure === 'error-result' ? { message: 'FAILED' } : undefined,
          });
        }
      },
      failure === 'bad-exit' ? 1 : 0,
    );
    const result = await createGeminiAdapter(supervisor, {}).run(turn(events));
    expect(result.status).toBe('failed');
    if (failure !== 'wrong-session') {
      expect(
        events
          .filter((e) => e.kind === 'text')
          .map((e) => e.text)
          .join(''),
      ).toBe('PARTIAL');
    }
  },
);
it('未知事件保留，取消不把成功终态误判为完成', async () => {
  const abort = new AbortController();
  const events: ProviderEvent[] = [];
  const supervisor = fakeProcess((launch) => {
    output(launch, { type: 'init', session_id: 'saved' });
    output(launch, { type: 'future_event', data: 1 });
    abort.abort();
    output(launch, { type: 'result', status: 'success' });
  });
  const result = await createGeminiAdapter(supervisor, {}).run(
    turn(events, { signal: abort.signal }),
  );
  expect(result.status).toBe('cancelled');
  expect(supervisor.stops).toBeGreaterThan(0);
  expect(events).toContainEqual({ kind: 'observation', data: { type: 'future_event', data: 1 } });
});
