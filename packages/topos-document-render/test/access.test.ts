import { describe, expect, it } from 'vitest';

import { documentRenderAccessOf } from '@/access.js';
import type { DocumentRenderer } from '@/renderer.js';

function renderer(): DocumentRenderer {
  return {
    status: async () => ({ available: true, version: '26.8.1.2', executable: '/lo/soffice' }),
    refresh: () => undefined,
    supports: () => true,
    toPdf: async () => new Uint8Array(),
    peekPdf: async () => undefined,
    render: async () => ({ totalPages: 0, pages: [] }),
  };
}

describe('交给插件的收窄视图', () => {
  it('只露 status / supports / render，status 不带落点与版本', async () => {
    const view = documentRenderAccessOf(renderer());

    expect(Object.keys(view).sort()).toEqual(['render', 'status', 'supports']);
    expect(await view.status()).toEqual({ available: true });
  });

  it('同一个渲染器永远答同一个视图', () => {
    const one = renderer();
    expect(documentRenderAccessOf(one)).toBe(documentRenderAccessOf(one));
    expect(documentRenderAccessOf(one)).not.toBe(documentRenderAccessOf(renderer()));
  });
});
