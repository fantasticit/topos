import { describe, expect, it } from 'vitest';

import { connectPluginSurface } from '@/client.js';
import { adoptDocumentStyleNonce, type StyleNonceDocument } from '@/style-nonce.js';

interface FakeElement {
  readonly localName: string;
  nonce: string;
}

/** 只演界面桥用到的两样：读 `<meta property="csp-nonce">`、按标签名造元素。 */
function documentOf(meta: { nonce?: string; attribute?: string } | null) {
  const created: FakeElement[] = [];
  const doc = {
    querySelector(selector: string) {
      if (selector !== 'meta[property="csp-nonce"]' || meta === null) {
        return null;
      }
      return {
        nonce: meta.nonce ?? '',
        getAttribute: (name: string) => (name === 'nonce' ? (meta.attribute ?? null) : null),
      };
    },
    createElement(tagName: string): FakeElement {
      const element = { localName: tagName.toLowerCase(), nonce: '' };
      created.push(element);
      return element;
    },
  };
  return { doc: doc as unknown as StyleNonceDocument & typeof doc, created };
}

describe('样式 nonce', () => {
  it('此后脚本创建的每个 <style> 都盖上宿主签发的 nonce，别的元素不碰', () => {
    const { doc } = documentOf({ nonce: 'n-1' });
    expect(adoptDocumentStyleNonce(doc)).toBe('n-1');
    const style = doc.createElement('style');
    const upper = doc.createElement('STYLE');
    const div = doc.createElement('div');
    expect([style.nonce, upper.nonce, div.nonce]).toEqual(['n-1', 'n-1', '']);
  });

  it('IDL 属性读不到时退回属性值（未做 nonce 隐藏的环境）', () => {
    const { doc } = documentOf({ attribute: 'n-attr' });
    expect(adoptDocumentStyleNonce(doc)).toBe('n-attr');
    expect(doc.createElement('style').nonce).toBe('n-attr');
  });

  it('文档里没有 nonce 时不改造元素工厂', () => {
    const { doc } = documentOf(null);
    const original = doc.createElement;
    expect(adoptDocumentStyleNonce(doc)).toBeUndefined();
    expect(doc.createElement).toBe(original);
  });

  it('重复接手只包一层', () => {
    const { doc } = documentOf({ nonce: 'n-1' });
    adoptDocumentStyleNonce(doc);
    const wrapped = doc.createElement;
    adoptDocumentStyleNonce(doc);
    expect(doc.createElement).toBe(wrapped);
  });

  it('连接界面时先接手样式 nonce，插件不必各自处理', () => {
    const adopted: string[] = [];
    void connectPluginSurface('fixture-route', {
      href: 'http://127.0.0.1/plugin?nonce=nonce-1&generation=1',
      parent: { postMessage: () => undefined },
      addMessageListener: () => undefined,
      removeMessageListener: () => undefined,
      randomId: () => 'id',
      adoptStyleNonce: () => adopted.push('adopted'),
    });
    expect(adopted).toEqual(['adopted']);
  });
});
