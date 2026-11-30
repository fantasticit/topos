import { afterEach, describe, expect, it } from 'vitest';
import { createBlobReadTool, createSessionRecordedLocators } from '@/blob-read';
import { makeLoopFixture, type LoopFixture } from '@topos/core/testing';

let fixture: LoopFixture | undefined;
afterEach(async () => fixture?.cleanup());

describe('有界回读保持原件与字节游标', () => {
  it('多语正文逐页可完整拼回，不将页头或预览另存为全文', async () => {
    fixture = await makeLoopFixture([]);
    const full = '汉字😀\\n"abc'.repeat(300);
    const bytes = new TextEncoder().encode(full);
    const ref = await fixture.toolContext.blobs.put(bytes);
    await fixture.log.append([
      {
        type: 'tool.result',
        callId: 'seed',
        name: 'Probe',
        output: '预览',
        locator: ref.locator,
        bytes: ref.bytes,
      },
    ]);
    const tool = createBlobReadTool({ locators: createSessionRecordedLocators(fixture.log) });
    const context = { ...fixture.toolContext, outputBudget: { maxCodeUnits: 500 } };
    let offset = 0;
    let recovered = '';
    while (offset < bytes.length) {
      const result = await tool.execute({ locator: ref.locator, offset }, context);
      expect(result.ok).toBe(true);
      expect(JSON.stringify(result.output).length).toBeLessThanOrEqual(500);
      expect(result.locator).toBe(ref.locator);
      expect(result.bytes).toBe(bytes.length);
      const match = /\[(\d+), (\d+)\)/u.exec(result.output);
      const from = Number(match?.[1]);
      const to = Number(match?.[2]);
      expect(from).toBe(offset);
      expect(to).toBeGreaterThan(offset);
      expect(to).toBeLessThanOrEqual(bytes.length);
      const body = result.output.slice(result.output.indexOf('\n') + 1);
      expect(new TextEncoder().encode(body)).toEqual(bytes.subarray(from, to));
      recovered += body;
      offset = to;
    }
    expect(recovered).toBe(full);
  });
});
