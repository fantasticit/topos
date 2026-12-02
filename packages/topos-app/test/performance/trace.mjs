import { Buffer } from 'node:buffer';
import { writeFile } from 'node:fs/promises';
// 独立 trace 轮用于辨别 ImageDecode / Paint / Raster / Composite / JS 成本；不与无埋点基线混用。
export async function beginTrace(context, page, destination) {
  const client = await context.newCDPSession(page);
  await client.send('Tracing.start', {
    transferMode: 'ReturnAsStream',
    categories:
      'devtools.timeline,blink.user_timing,loading,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.frame',
  });
  return async () => {
    const complete = new Promise((resolve) => client.once('Tracing.tracingComplete', resolve));
    await client.send('Tracing.end');
    const { stream } = await complete;
    const chunks = [];
    let eof = false;
    while (!eof) {
      const row = await client.send('IO.read', { handle: stream });
      chunks.push(Buffer.from(row.data, row.base64Encoded ? 'base64' : 'utf8'));
      eof = row.eof;
    }
    await client.send('IO.close', { handle: stream });
    await writeFile(destination, Buffer.concat(chunks));
    await client.detach();
  };
}
