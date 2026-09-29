import { expect, it } from 'vitest';

import { retrievePayloadOf } from '@/features/library/data/library-commands.js';

it('HTML预览地址只由客户端用已知宿主来源和短期凭据组装', () => {
  const value = {
    name: 'report.html',
    mediaType: 'text/html',
    bytes: 'YQ==',
    htmlPreviewToken: 'one/two',
  };
  expect([
    retrievePayloadOf(value, 'http://127.0.0.1:4321')?.htmlPreviewUrl,
    retrievePayloadOf(value)?.htmlPreviewUrl,
  ]).toEqual(['http://127.0.0.1:4321/html-preview/one%2Ftwo', undefined]);
});
