/**
 * 服务端事件流（`text/event-stream`）→ 一条条已解析的 JSON 事件。
 *
 * Messages 流的每条事件的 `data:` 都是一个自带 `type` 的 JSON 对象，`event:` 行与它重复，
 * 因此只读 `data:`。一条事件可以跨多行 `data:`，按规范以换行拼接；空行结束一条事件。
 * 解析不了的数据原样交出字符串，由翻译层折成 `unknown`——端点多发一种心跳不该让运行失败。
 */
function parseData(lines: readonly string[]): unknown {
  const data = lines.join('\n');
  try {
    return JSON.parse(data) as unknown;
  } catch {
    return data;
  }
}

function* eventsIn(buffer: string): Generator<{ readonly event: unknown; readonly rest: string }> {
  let rest = buffer;
  for (;;) {
    const match = /\r?\n\r?\n/.exec(rest);
    if (match === null) {
      return;
    }
    const block = rest.slice(0, match.index);
    rest = rest.slice(match.index + match[0].length);
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''));
    yield { event: data.length === 0 ? undefined : parseData(data), rest };
  }
}

export async function* readServerSentEvents(response: Response): AsyncIterable<unknown> {
  if (response.body === null) {
    return;
  }
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    for (const { event, rest } of eventsIn(buffer)) {
      buffer = rest;
      if (event !== undefined) {
        yield event;
      }
    }
  }
  buffer += decoder.decode();
  for (const { event } of eventsIn(`${buffer}\n\n`)) {
    if (event !== undefined) {
      yield event;
    }
  }
}
