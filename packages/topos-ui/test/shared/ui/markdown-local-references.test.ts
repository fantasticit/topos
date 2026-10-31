import { describe, expect, it } from 'vitest';

import {
  LOCAL_REFERENCE_TAG,
  rehypeLocalReferences,
  type HastNode,
} from '@/shared/ui/markdown-local-references.js';

function link(href: string | undefined, text = '看'): HastNode {
  return {
    type: 'element',
    tagName: 'a',
    properties: href === undefined ? {} : { href },
    children: [{ type: 'text', value: text }],
  };
}

function image(src: string, alt?: string): HastNode {
  return {
    type: 'element',
    tagName: 'img',
    properties: alt === undefined ? { src } : { src, alt },
    children: [],
  };
}

function transform(...children: HastNode[]): HastNode {
  const tree: HastNode = { type: 'root', children };
  rehypeLocalReferences()(tree);
  return tree;
}

function only(tree: HastNode): HastNode {
  const [first] = tree.children ?? [];
  if (first === undefined) {
    throw new Error('树是空的');
  }
  return first;
}

describe('rehype：识别正文里的本地引用', () => {
  it('无协议的链接都改成本地引用，原始路径一个字不改（越界与否留给注入方判）', () => {
    for (const href of [
      'out/a.png',
      './a.png',
      '../../etc/passwd',
      '/Users/x/ws/a.png',
      '~/a.png',
    ]) {
      const node = only(transform(link(href)));
      expect(node.tagName).toBe(LOCAL_REFERENCE_TAG);
      expect(node.properties).toEqual({ dataLocalRef: href, dataKind: 'link' });
      expect(node.children).toEqual([{ type: 'text', value: '看' }]);
    }
  });

  it('百分号编码还原成文件系统里的名字', () => {
    const node = only(transform(link('out/a%20b%E5%9B%BE.png')));
    expect(node.properties?.dataLocalRef).toBe('out/a b图.png');
  });

  it('外链、锚点、协议相对地址与无地址的链接原样不动', () => {
    for (const href of ['https://127.0.0.1/x', 'mailto:***@***', '#anchor', '//cdn/x.png']) {
      expect(only(transform(link(href))).tagName).toBe('a');
    }
    expect(only(transform(link(undefined))).tagName).toBe('a');
  });

  it('图片语法改成本地引用，文字取替代文字，替代文字为空时取文件名', () => {
    const named = only(transform(image('out/a.png', '月下云海')));
    expect(named.tagName).toBe(LOCAL_REFERENCE_TAG);
    expect(named.properties).toEqual({ dataLocalRef: 'out/a.png', dataKind: 'image' });
    expect(named.children).toEqual([{ type: 'text', value: '月下云海' }]);
    const unnamed = only(transform(image('out/%E5%9B%BE.png', '')));
    expect(unnamed.children).toEqual([{ type: 'text', value: '图.png' }]);
  });

  it('外链图片保持内联', () => {
    expect(only(transform(image('https://127.0.0.1/a.png', 'a'))).tagName).toBe('img');
  });

  it('链接里包着的本地图片降成文字，不在可点元素里再嵌一个可点元素', () => {
    for (const href of ['out/b.png', 'https://127.0.0.1/b']) {
      const outer = only(
        transform({
          type: 'element',
          tagName: 'a',
          properties: { href },
          children: [image('out/a.png', '图')],
        }),
      );
      expect(outer.children).toEqual([{ type: 'text', value: '图' }]);
    }
  });
});
