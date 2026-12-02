import { randomUUID } from 'node:crypto';
import { mkdir, realpath, lstat } from 'node:fs/promises';
import path from 'node:path';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import { scopedDocuments, type PluginControlContext } from '@topos/plugin-node-api';
import { git } from './git-runner.js';
interface Checkout {
  workspaceId: string;
  baseOid: string;
  state: 'creating' | 'attached' | 'removed' | 'failed';
  identity?: { root: string; dev: string; ino: string };
}
interface Lease {
  id: string;
  checkoutId: string;
  sessionId: string;
}
async function checkoutIdentity(target: string) {
  const info = await lstat(target, { bigint: true });
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new ControlError('PATH_CHANGED', '隔离目录身份已变化，已停止操作并保留文件。');
  }
  return { root: await realpath(target), dev: String(info.dev), ino: String(info.ino) };
}
async function assertCheckoutIdentity(target: string, checkout: Checkout) {
  const current = await checkoutIdentity(target);
  if (
    checkout.identity === undefined ||
    Object.entries(current).some(
      ([key, value]) => checkout.identity![key as keyof typeof current] !== value,
    )
  ) {
    throw new ControlError('PATH_CHANGED', '隔离目录身份已变化，已停止操作并保留文件。');
  }
}
async function baseCommit(context: PluginControlContext, workspaceId: string, baseRef: string) {
  if (!/^[A-Za-z0-9][A-Za-z0-9/_.-]{0,200}$/u.test(baseRef) || baseRef.includes('..')) {
    throw new ControlError('INVALID_PARAMS', '基准引用无效，请重新选择仓库分支。');
  }
  return (await git(context, workspaceId, ['rev-parse', '--verify', `${baseRef}^{commit}`])).trim();
}
export async function checkouts(
  context: PluginControlContext,
  method: string,
  workspaceId: string,
  params: Record<string, unknown>,
) {
  const store = scopedDocuments<Checkout>(context, 'development-workbench');
  const leases = scopedDocuments<Lease[]>(context, 'development-workbench');
  const leaseDocument = await leases.read('leases');
  const held = leaseDocument?.value ?? [];
  if (method === 'checkout.create') {
    const id = `checkout-${randomUUID()}`;
    const baseOid = await baseCommit(context, workspaceId, requiredString(params, 'baseRef'));
    const value: Checkout = { workspaceId, baseOid, state: 'creating' };
    await store.write(id, 0, value);
    const parent = path.join(
      context.runtime!.layout.user(context.userId!).dataDir('development-workbench'),
      'checkouts',
    );
    await mkdir(parent, { recursive: true });
    try {
      await git(context, workspaceId, [
        'worktree',
        'add',
        '--detach',
        '--',
        path.join(parent, id),
        baseOid,
      ]);
      value.identity = await checkoutIdentity(path.join(parent, id));
      value.state = 'attached';
    } catch (error) {
      value.state = 'failed';
      await store.write(id, 1, value);
      throw error;
    }
    await store.write(id, 1, value);
    return { id, ...value };
  }
  const id = requiredString(params, 'id');
  const record = await store.read(id);
  if (record === null || record.value.workspaceId !== workspaceId || !id.startsWith('checkout-')) {
    throw new ControlError('NOT_FOUND', '隔离目录不可访问，请重新选择。');
  }
  const target = path.join(
    context.runtime!.layout.user(context.userId!).dataDir('development-workbench'),
    'checkouts',
    id,
  );
  if (method === 'checkout.inspect') {
    return { id, ...record.value, leases: held.filter((x) => x.checkoutId === id) };
  }
  if (method === 'checkout.acquire') {
    await assertCheckoutIdentity(target, record.value);
    const sessionId = requiredString(params, 'sessionId');
    if (
      record.value.state !== 'attached' ||
      !(await context.sessions?.exists?.(workspaceId, sessionId))
    ) {
      throw new ControlError('ACCESS_DENIED', '任务或开发目录不可用，无法建立引用。');
    }
    const existing = held.find((x) => x.checkoutId === id && x.sessionId === sessionId);
    if (existing !== undefined) {
      return existing;
    }
    const lease = { id: randomUUID(), checkoutId: id, sessionId };
    await leases.write('leases', leaseDocument?.revision ?? 0, [...held, lease]);
    return lease;
  }
  if (method === 'checkout.release-lease') {
    await leases.write(
      'leases',
      leaseDocument?.revision ?? 0,
      held.filter((x) => !(x.checkoutId === id && x.id === params.leaseId)),
    );
    return { released: true };
  }
  if (held.some((x) => x.checkoutId === id)) {
    return { id, state: 'waiting-for-release' };
  }
  if (record.value.state === 'removed') {
    return { id, state: 'removed' };
  }
  await assertCheckoutIdentity(target, record.value);
  const dirty = await git(context, workspaceId, ['-C', target, 'status', '--porcelain=v1']);
  if (dirty.trim()) {
    throw new ControlError(
      'DIRTY_CHECKOUT',
      '隔离目录仍有改动，已保留原目录。请先提交或备份后重试。',
    );
  }
  await git(context, workspaceId, ['worktree', 'remove', '--', target]);
  await store.write(id, record.revision, { ...record.value, state: 'removed' });
  return { id, state: 'removed' };
}
