import { randomUUID } from 'node:crypto';
import { nativeError } from './window-registry.js';

interface SurfaceLease {
  surfaceRef: string;
  windowId: string;
  generation: string;
  moving?: string;
}
interface Transfer {
  token: string;
  source: string;
  target: string;
  ref: string;
  generation: string;
  expiresAt: number;
}
/** 内容与草稿不复制，只转移唯一承载租约。目标 ready 由窗口 owner 的精确检查点确认。 */
export class SurfaceTransferRegistry {
  private readonly leases = new Map<string, SurfaceLease>();
  private readonly transfers = new Map<string, Transfer>();
  constructor(private readonly ready: (owner: object, windowId: string) => void) {}
  register(owner: object, windowId: string, surfaceRef: string) {
    this.ready(owner, windowId);
    if (this.leases.has(surfaceRef) || this.leases.size >= 128 || surfaceRef.length > 128) {
      return nativeError('SURFACE_ALREADY_OWNED', '内容已在其他窗口中打开。请返回原窗口。');
    }
    const lease = { surfaceRef, windowId, generation: randomUUID() };
    this.leases.set(surfaceRef, lease);
    return { ...lease };
  }
  begin(owner: object, ref: string, source: string, target: string, generation: string) {
    this.expire();
    this.ready(owner, source);
    const lease = this.leases.get(ref);
    if (
      source === target ||
      lease?.windowId !== source ||
      lease.generation !== generation ||
      lease.moving !== undefined
    ) {
      return nativeError('SURFACE_LEASE_CONFLICT', '内容位置已变化。请重新打开内容后重试。');
    }
    const token = randomUUID();
    const transfer = { token, ref, source, target, generation, expiresAt: Date.now() + 5_000 };
    lease.moving = token;
    this.transfers.set(token, transfer);
    return { ...transfer };
  }
  accept(owner: object, token: string) {
    this.expire();
    const transfer = this.require(token);
    this.ready(owner, transfer.target);
    const lease = this.leases.get(transfer.ref);
    if (lease?.moving !== token || lease.generation !== transfer.generation) {
      return nativeError('SURFACE_LEASE_CONFLICT', '内容交接已失效。请返回原窗口重试。');
    }
    const next = { surfaceRef: transfer.ref, windowId: transfer.target, generation: randomUUID() };
    this.leases.set(transfer.ref, next);
    this.transfers.delete(token);
    return next;
  }
  cancel(owner: object, token: string) {
    this.expire();
    const transfer = this.require(token);
    this.ready(owner, transfer.source);
    this.rollback(token);
    return { cancelled: true };
  }
  read() {
    this.expire();
    return {
      leases: [...this.leases.values()].map((lease) => ({ ...lease })),
      moving: this.transfers.size,
    };
  }
  pending(owner: object, windowId: string) {
    this.expire();
    this.ready(owner, windowId);
    return [...this.transfers.values()]
      .filter((entry) => entry.target === windowId)
      .map((entry) => ({ token: entry.token, surfaceRef: entry.ref }));
  }
  private require(token: string) {
    const transfer = this.transfers.get(token);
    if (transfer === undefined) {
      return nativeError('SURFACE_TRANSFER_EXPIRED', '内容交接已过期。请在原窗口重新打开。');
    }
    return transfer;
  }
  private rollback(token: string) {
    const transfer = this.transfers.get(token);
    if (transfer !== undefined) {
      const lease = this.leases.get(transfer.ref);
      if (lease?.moving === token) {
        delete lease.moving;
      }
    }
    this.transfers.delete(token);
  }
  private expire() {
    for (const [token, transfer] of this.transfers) {
      if (transfer.expiresAt <= Date.now()) {
        this.rollback(token);
      }
    }
  }
}
