import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { PageEditor } from '@/surface/collaboration/PageEditor.js';

afterEach(() => {
  cleanup();
  document.querySelector('meta[property="csp-nonce"]')?.remove();
});

it('页面编辑器把宿主签发的 CSP nonce 传给受限预览', () => {
  const meta = document.createElement('meta');
  meta.setAttribute('property', 'csp-nonce');
  meta.nonce = 'host-document-nonce';
  document.head.append(meta);
  render(
    <PageEditor
      client={{
        async callControl() {
          return [];
        },
      }}
      page={{
        id: 'page-1',
        title: '方案',
        version: 1,
        role: 'owner',
        files: { 'index.html': '<main>页面</main><script>window.ready = true</script>' },
      }}
      comments={[]}
      members={[]}
      publishedVersion={null}
      onPublished={vi.fn()}
      onPage={vi.fn()}
      onComments={vi.fn()}
      onMembers={vi.fn()}
      onBack={vi.fn()}
    />,
  );
  const frame = screen.getByTitle('页面预览') as HTMLIFrameElement;
  expect(frame.srcdoc).toContain('<script nonce="host-document-nonce">');
  expect(frame.srcdoc).toContain(
    '<script nonce="host-document-nonce">window.ready = true</script>',
  );
});
