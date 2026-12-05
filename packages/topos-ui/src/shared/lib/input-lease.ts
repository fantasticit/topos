import type { ComposerInputTicket } from '@topos/plugin-contract';

/** 输入更新和消费都会使凭证失效；不能把迟到结果插入另一份草稿。 */
export function createInputLease(draftId: string) {
  let revision = 0;
  let capture = 0;
  let current: ComposerInputTicket | undefined;
  return {
    invalidate() {
      revision += 1;
      current = undefined;
    },
    capture(from: number, to: number): ComposerInputTicket {
      current = { draftId, revision, capture: ++capture, from, to };
      return { ...current };
    },
    consume(ticket: ComposerInputTicket, blocked: boolean): boolean {
      if (
        blocked ||
        current === undefined ||
        !Object.keys(current).every(
          (key) =>
            ticket[key as keyof ComposerInputTicket] === current![key as keyof ComposerInputTicket],
        )
      ) {
        return false;
      }
      current = undefined;
      revision += 1;
      return true;
    },
  };
}
