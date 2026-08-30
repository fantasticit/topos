import { describe, expect, it } from 'vitest';
import { createSessionMemberService } from '@/node/session-members';

describe('会话成员服务', () => {
  it('会话释放取消全部成员并等待实际执行清理，不把名册终态当执行结束', async () => {
    const service = createSessionMemberService();
    const ticket = service.pool.of('one').begin({ workId: 'w', member: 'member' });
    let release!: () => void;
    const completion = new Promise<void>((resolve) => {
      release = resolve;
    });
    service.track(completion);
    let closed = false;
    const closing = service.dispose().then(() => {
      closed = true;
    });
    expect(ticket.signal.aborted).toBe(true);
    await Promise.resolve();
    expect(closed).toBe(false);
    release();
    await closing;
    expect(closed).toBe(true);
  });
});
