/**
 * 「这一句交给谁」（design §23.15 v2 修订·偏差 2）：输入框扩展只读得到自己插件的收件人、只写得了
 * 自己的附注；交给谁说不清时一份附注都不带（fail-closed）。
 */
import { describe, expect, it } from 'vitest';

import {
  addonVisible,
  addressedOwnerOf,
  annotationsFor,
  draftAnswerOf,
} from '@/features/conversation/ui/composer/composer-address.js';
import { recipientOwnerOf } from '@/features/mention-sources/index.js';

const A = '@fixture/a';
const B = '@fixture/b';
const annotate = () => undefined;

describe('这一句交给谁', () => {
  it('有收件人只看收件人归属，没有收件人看会话归属；认不出归属即谁都不是', () => {
    expect(addressedOwnerOf({ recipient: { id: 'x', label: 'X', owner: A }, holder: B })).toBe(A);
    expect(addressedOwnerOf({ holder: B })).toBe(B);
    expect(addressedOwnerOf({ recipient: { id: 'x', label: 'X' }, holder: B })).toBeUndefined();
  });

  it('草稿只对收件人的主人说出收件人；别家只拿到「没有」', () => {
    const address = { recipient: { id: 'x', label: 'X', owner: A }, annotate };
    expect(draftAnswerOf(address, A)).toEqual({
      addressed: true,
      recipient: { id: 'x', label: 'X' },
    });
    expect(draftAnswerOf(address, B)).toEqual({ addressed: false, recipient: null });
  });

  it('提交只带交给的那家写下的那一份；交给谁说不清就一份都不带', () => {
    const notes = new Map([
      [A, { project: '/a' }],
      [B, { project: '/b' }],
    ]);
    expect(annotationsFor({ recipient: { id: 'x', label: 'X', owner: A } }, notes)).toEqual({
      [A]: { project: '/a' },
    });
    expect(
      annotationsFor({ recipient: { id: 'x', label: 'X' }, holder: B }, notes),
    ).toBeUndefined();
    expect(annotationsFor({}, notes)).toBeUndefined();
  });

  it('addressed 的扩展只在交给它所属插件时出现；always 的一直在', () => {
    const address = { holder: A };
    expect(addonVisible({ pluginId: A, composerVisibility: 'addressed' }, address)).toBe(true);
    expect(addonVisible({ pluginId: B, composerVisibility: 'addressed' }, address)).toBe(false);
    expect(addonVisible({ pluginId: B }, address)).toBe(true);
    expect(addonVisible({ pluginId: A, composerVisibility: 'held' }, address)).toBe(true);
    expect(
      addonVisible(
        { pluginId: A, composerVisibility: 'held' },
        { recipient: { id: 'x', label: 'X', owner: A } },
      ),
    ).toBe(false);
  });

  it('收件人归属只认作为收件人登记、且恰好一家给出这个标识的那一节', () => {
    const section = (owner: string, insert?: 'recipient') => ({
      owner,
      source: 's',
      title: 't',
      ...(insert === undefined ? {} : { insert }),
      candidates: [{ owner, source: 's', id: 'x', label: 'X' }],
    });
    expect(recipientOwnerOf([section(A, 'recipient'), section(B)], 'x')).toBe(A);
    expect(
      recipientOwnerOf([section(A, 'recipient'), section(B, 'recipient')], 'x'),
    ).toBeUndefined();
    expect(recipientOwnerOf([section(A)], 'x')).toBeUndefined();
  });
});
