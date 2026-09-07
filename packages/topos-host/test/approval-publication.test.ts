import { expect, it } from 'vitest';
import { mkdir, mkdtemp, realpath, rename, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openSessionContext } from '@topos/core';
import { createApprovalGate } from '@topos/core/extension';
import { openWorkspace, withHost } from '@/../test/support.js';

function barrier() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

it.each(['workspace', 'session'] as const)(
  '%s 发布时路径变化不能扩大已审计的授权',
  async (scope) => {
    const testRoot = await realpath(
      await mkdtemp(path.join(tmpdir(), 'topos-approval-publication-')),
    );
    try {
      await withHost(async (host) => {
        await openWorkspace(host, 'workspace-a');
        await host.security.writeSettings('workspace-a', 'workspace', { mode: 'strict' });
        const workspace = await host.workspaceOf('workspace-a');
        const approved = path.join(testRoot, 'approved');
        const unapproved = path.join(testRoot, 'unapproved');
        await mkdir(approved);
        await mkdir(unapproved);
        const session = openSessionContext(workspace, { sessionId: 'path-publication' });
        const policy = host.security.policyFor({
          workspaceId: 'workspace-a',
          session: session.log,
          unattended: false,
        });
        const original = policy.audit!;
        let changed = false;
        const gate = createApprovalGate({
          policy: {
            ...policy,
            audit: {
              ...original,
              resolved: async (outcome) => {
                await original.resolved(outcome);
                if (!changed) {
                  changed = true;
                  await rename(approved, path.join(testRoot, 'displaced'));
                  await symlink(unapproved, approved, 'junction');
                }
              },
            },
          },
          permission: async (request) => ({
            type: 'permission',
            decision: 'allowed-once',
            candidateId: request.candidates!.find(
              (item) => item.scope === scope && item.action === 'allow',
            )!.id,
          }),
        });
        const outcome = await gate.authorize({
          callId: 'write',
          toolName: 'Write',
          input: {},
          effect: 'write',
          target: { kind: 'path', access: 'write', root: approved },
          pathTarget: 'directory',
        });
        expect(outcome).toMatchObject({ decision: 'rejected', cause: 'persistence-failed' });
        expect((await policy.load()).rules).toEqual([]);
        const inherited = createApprovalGate({
          policy: host.security.policyFor({
            workspaceId: 'workspace-a',
            session: session.log,
            unattended: true,
          }),
        });
        expect(
          await inherited.authorize({
            callId: 'unapproved',
            toolName: 'Write',
            input: {},
            effect: 'write',
            target: { kind: 'path', access: 'write', root: unapproved },
          }),
        ).toMatchObject({ decision: 'unavailable', decisionSource: 'no-channel' });
      });
    } finally {
      await rm(testRoot, { recursive: true, force: true });
    }
  },
);

it.each(['workspace', 'session'] as const)(
  '%s 授权在裁决审计成功前不可见，审计失败后不能被继承',
  async (scope) => {
    await withHost(async (host) => {
      await openWorkspace(host, 'workspace-a');
      await host.security.writeSettings('workspace-a', 'workspace', { mode: 'strict' });
      const workspace = await host.workspaceOf('workspace-a');
      const session = openSessionContext(workspace, { sessionId: 'publication' });
      const policy = host.security.policyFor({
        workspaceId: 'workspace-a',
        session: session.log,
        unattended: false,
      });
      const entered = barrier();
      const release = barrier();
      const original = policy.audit!;
      const gate = createApprovalGate({
        policy: {
          ...policy,
          audit: {
            ...original,
            resolved: async () => {
              entered.release();
              await release.promise;
              throw new Error('裁决写入失败');
            },
          },
        },
        permission: async (request) => ({
          type: 'permission',
          decision: 'allowed-once',
          candidateId: request.candidates!.find(
            (item) => item.scope === scope && item.action === 'allow',
          )!.id,
        }),
      });
      const subject = {
        callId: 'first',
        toolName: 'NetworkProbe',
        input: {},
        effect: 'external',
        target: { kind: 'network', protocol: 'https', host: 'localhost', port: 9443 },
      } as const;
      const first = gate.authorize(subject);
      await entered.promise;
      const inherited = createApprovalGate({
        policy: host.security.policyFor({
          workspaceId: 'workspace-a',
          session: session.log,
          unattended: true,
        }),
      });
      let during;
      try {
        during = await inherited.authorize({ ...subject, callId: 'concurrent' });
      } finally {
        release.release();
      }
      expect(await first).toMatchObject({ decision: 'rejected', decisionSource: 'audit-failure' });
      expect(during).toMatchObject({ decision: 'unavailable', decisionSource: 'no-channel' });
      expect(await inherited.authorize({ ...subject, callId: 'later' })).toMatchObject({
        decision: 'unavailable',
        decisionSource: 'no-channel',
      });
      expect((await policy.load()).rules).toEqual([]);
    });
  },
);
