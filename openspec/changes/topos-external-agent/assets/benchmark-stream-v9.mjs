import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createClaudeAdapter } from '../../../../packages/topos-plugin-external-agent/dist/providers/claude.js';
const records = (await readFile(process.argv[2], 'utf8'))
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line).value);
const source = records
  .filter((event) => event.kind === 'provider' && event.data)
  .map((event) => event.data);
let emitted = 0;
let preserved = 0;
let original = 0;
let estimateEvents = 0;
function characters(event) {
  if (event.kind === 'text') {
    return event.text.length;
  }
  if (event.kind !== 'observation') {
    return 0;
  }
  return String(
    event.data?.delta?.partial_json ??
      event.data?.delta?.thinking ??
      event.data?.delta?.signature ??
      '',
  ).length;
}
const hashes = () =>
  Object.fromEntries(
    ['text', 'partial_json', 'thinking', 'signature'].map((key) => [key, createHash('sha256')]),
  );
const beforeHashes = hashes();
const afterHashes = hashes();
function hashEvent(hashes, event) {
  if (event.kind === 'text') {
    hashes.text.update(event.text);
  }
  if (event.kind === 'observation') {
    for (const key of ['partial_json', 'thinking', 'signature']) {
      const value = event.data?.delta?.[key];
      if (typeof value === 'string') {
        hashes[key].update(value);
      }
    }
  }
}
const supervisor = {
  dispose: async () => {},
  launch: async (options) => {
    let finish;
    const exited = new Promise((resolve) => {
      finish = resolve;
    });
    return {
      exited,
      stop: async () => finish({ code: 0 }),
      end: () => finish({ code: 0 }),
      write: async () => {
        const output = (value) => options.stdout(Buffer.from(`${JSON.stringify(value)}\n`));
        for (const event of source) {
          original += characters(event);
          hashEvent(beforeHashes, event);
          if (event.kind === 'text') {
            output({
              type: 'stream_event',
              event: {
                type: 'content_block_delta',
                delta: { type: 'text_delta', text: event.text },
              },
            });
          }
          if (event.kind === 'observation') {
            const value = event.data;
            if (value?.type?.startsWith('content_block_') || value?.type?.startsWith('message_')) {
              output({ type: 'stream_event', event: value });
            } else {
              output(value);
            }
          }
        }
        output({ type: 'result', subtype: 'success', is_error: false });
      },
    };
  },
};
const start = performance.now();
const result = await createClaudeAdapter(supervisor, {}).run({
  profile: { id: 'claude', provider: 'claude', name: 'Claude', command: 'unused', enabled: true },
  cwd: process.cwd(),
  prompt: 'REPLAY_ONLY',
  signal: new AbortController().signal,
  emit: async (event) => {
    emitted++;
    preserved += characters(event);
    hashEvent(afterHashes, event);
    if (event.kind === 'observation' && event.data?.subtype === 'thinking_tokens') {
      estimateEvents += event.data.mergedEvents ?? 1;
    }
  },
});
const exact = Object.keys(beforeHashes).every(
  (key) => beforeHashes[key].digest('hex') === afterHashes[key].digest('hex'),
);
process.stdout.write(
  JSON.stringify({
    sourceEvents: source.length,
    emitted,
    estimateEvents,
    originalCharacters: original,
    preservedCharacters: preserved,
    exact,
    status: result.status,
    processingMs: Math.round(performance.now() - start),
  }),
);
