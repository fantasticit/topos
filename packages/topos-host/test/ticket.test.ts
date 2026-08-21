/**
 * 一次性握手票据的判定层。
 *
 * 这里守的是「页面上不再驻留长期凭证」那条改动的**另一半**：把凭证从页面挪走
 * 只有在「挪过去的那个东西真的用一次就废、真的会过期」时才有意义。
 */
import { describe, expect, it } from 'vitest';

import { createTicketBook } from '@/ticket.js';

describe('一次性握手票据', () => {
  it('兑过一次的票据第二次不认', () => {
    const book = createTicketBook();
    const ticket = book.mint();
    expect(book.redeem(ticket)).toBe(true);
    expect(book.redeem(ticket)).toBe(false);
  });

  it('两张票据各自独立：兑掉一张不影响另一张', () => {
    const book = createTicketBook();
    const first = book.mint();
    const second = book.mint();
    expect(book.redeem(first)).toBe(true);
    expect(book.redeem(second)).toBe(true);
  });

  it('过期的票据不认——一张躺在页面里过夜的票据就是一枚长期凭证', () => {
    let clock = 1_000;
    const book = createTicketBook({ now: () => clock, ttlMs: 500 });
    const ticket = book.mint();
    clock += 500;
    expect(book.redeem(ticket)).toBe(false);
  });

  it('还没到期的票据认', () => {
    let clock = 1_000;
    const book = createTicketBook({ now: () => clock, ttlMs: 500 });
    const ticket = book.mint();
    clock += 499;
    expect(book.redeem(ticket)).toBe(true);
  });

  it('没给、给空串、给别的字符串一律不认', () => {
    const book = createTicketBook();
    book.mint();
    expect(book.redeem(undefined)).toBe(false);
    expect(book.redeem('')).toBe(false);
    expect(book.redeem('0'.repeat(64))).toBe(false);
  });

  it('两次签出的票据不一样——可预测的票据等于没有票据', () => {
    const book = createTicketBook();
    expect(book.mint()).not.toBe(book.mint());
  });

  it('未兑现的票据攒到上限就丢最旧的那些，不许无限攒', () => {
    const book = createTicketBook({ limit: 3 });
    const oldest = book.mint();
    book.mint();
    book.mint();
    const newest = book.mint();
    expect(book.redeem(oldest)).toBe(false);
    expect(book.redeem(newest)).toBe(true);
  });
});
