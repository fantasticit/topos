import { expect, it } from 'vitest';
import { createGenUiTool } from '@/tool.js';

it('工具把通过校验的完整界面交回运行时记录，不发起模型或外部操作', async () => {
  const document = { items: [{ type: 'text', content: '数据说明' }] };
  const result = await createGenUiTool().execute({ document });
  expect(result.ok).toBe(true);
  expect(JSON.parse(result.output)).toEqual(document);
});

it('坏界面返回可纠正的工具失败而非成功或抛错', async () => {
  expect(
    await createGenUiTool().execute({ document: { items: [{ type: 'html' }] } }),
  ).toMatchObject({ ok: false, code: 'invalid-input' });
});
