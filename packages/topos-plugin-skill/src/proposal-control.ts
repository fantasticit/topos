import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { assertSafePathSegment, userDataDocKey } from '@topos/core';
import { ControlError, requiredString } from '@topos/core/plugin-control';
import { scopedDocuments, type PluginControlContext } from '@topos/plugin-node-api';
import {
  proposalDigest,
  proposalFiles,
  readProposalTarget,
  type ProposalFile,
} from './proposal-files.js';
import {
  assertProposalDirectory,
  publishProposal,
  recoverProposal,
  type ProposalJournal,
} from './proposal-transaction.js';
export const PROPOSAL_METHODS = [
  'skill.proposal.snapshot',
  'skill.proposal.preview',
  'skill.proposal.apply',
] as const;
interface Review {
  name: string;
  baseRevision: string;
  proposalDigest: string;
  files: ProposalFile[];
  expiresAt: number;
  receipt?: { revision: string; receiptId: string; name: string; previousRevision: string };
  requestId?: string;
}
function proposalScope(context: PluginControlContext) {
  if (
    context.runtime === undefined ||
    context.userId === undefined ||
    context.runtime.docs.runExclusive === undefined
  ) {
    throw new ControlError('SCOPE_UNAVAILABLE', '技能写入能力不可用，请重新打开应用后重试。');
  }
  const runtime = context.runtime;
  const userId = context.userId;
  return { runtime, userId };
}
async function previewProposal(
  method: string,
  params: Record<string, unknown>,
  root: string,
  reviews: ReturnType<typeof scopedDocuments<Review>>,
) {
  const name = assertSafePathSegment(requiredString(params, 'name'), 'skill');
  if (name.startsWith('.')) {
    throw new ControlError('INVALID_PARAMS', '技能名称不能以句点开头。');
  }
  const snapshot = await readProposalTarget(path.join(root, name));
  if (method === 'skill.proposal.snapshot') {
    return { name, ...snapshot };
  }
  const files = proposalFiles(params.files);
  const token = randomUUID();
  const value: Review = {
    name,
    baseRevision: snapshot.revision,
    proposalDigest: proposalDigest(files),
    files,
    expiresAt: Date.now() + 30 * 60000,
  };
  await reviews.write(`review-${token}`, 0, value);
  return {
    reviewToken: token,
    proposalDigest: value.proposalDigest,
    baseRevision: snapshot.revision,
    changes: files.map((file) => ({
      path: file.path,
      before: snapshot.files.find((x) => x.path === file.path)?.body ?? null,
      after: file.body,
    })),
    removed: snapshot.files.filter((x) => !files.some((f) => f.path === x.path)).map((x) => x.path),
  };
}
export async function handleProposal(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const { runtime, userId } = proposalScope(context);
  const root = runtime.layout.user(userId).dataDir('skills');
  const area = runtime.layout.user(userId).dataDir('skill-proposals');
  await assertProposalDirectory(root);
  await assertProposalDirectory(area);
  const reviews = scopedDocuments<Review>(context, 'skill-proposals');
  const journals = scopedDocuments<ProposalJournal>(context, 'skill-proposals');
  if (method !== 'skill.proposal.apply') {
    return previewProposal(method, params, root, reviews);
  }
  const token = assertSafePathSegment(requiredString(params, 'reviewToken'), 'review');
  const requestId = requiredString(params, 'requestId');
  const review = await reviews.read(`review-${token}`);
  if (review === null) {
    throw new ControlError('NOT_FOUND', '审阅记录不存在，请重新预览提案。');
  }
  const value = review.value;
  const files = proposalFiles(params.files);
  if (
    proposalDigest(files) !== value.proposalDigest ||
    params.proposalDigest !== value.proposalDigest
  ) {
    throw new ControlError('PROPOSAL_CHANGED', '提案内容已经变化，请重新审阅。');
  }
  return runtime.docs.runExclusive!(
    userDataDocKey(userId, 'skill-proposals', `locks/${value.name}.json`),
    async () => {
      const latest = (await reviews.read(`review-${token}`))!;
      if (latest.value.receipt !== undefined) {
        if (latest.value.requestId !== requestId) {
          throw new ControlError('ALREADY_APPLIED', '该提案已应用，请查看已有技能。');
        }
        return latest.value.receipt;
      }
      const journalId = `journal-${token}`;
      const prior = await journals.read(journalId);
      if (prior?.value.state === 'committed') {
        return completeReview(reviews, token, latest.revision, value, requestId);
      }
      if (prior?.value.state === 'prepared') {
        const recovered = await recoverProposal(root, prior.value, area);
        await journals.write(journalId, prior.revision, { ...prior.value, state: recovered });
        if (recovered === 'committed') {
          return completeReview(reviews, token, latest.revision, value, requestId);
        }
      }
      if (value.expiresAt < Date.now()) {
        throw new ControlError('REVIEW_EXPIRED', '审阅已过期，请重新预览。');
      }
      const journal: ProposalJournal = {
        token,
        name: value.name,
        before: value.baseRevision,
        after: value.proposalDigest,
        state: 'prepared',
      };
      const existing = await journals.read(journalId);
      await publishProposal({
        root,
        area,
        journal,
        files,
        active: () => {
          context.userScope?.assertActive();
          context.signal?.throwIfAborted();
        },
        prepare: async () => {
          await journals.write(journalId, existing?.revision ?? 0, journal);
        },
      });
      const prepared = (await journals.read(journalId))!;
      await journals.write(journalId, prepared.revision, { ...journal, state: 'committed' });
      return completeReview(reviews, token, latest.revision, value, requestId);
    },
  );
}
async function completeReview(
  reviews: ReturnType<typeof scopedDocuments<Review>>,
  token: string,
  revision: number,
  value: Review,
  requestId: string,
) {
  const receipt = {
    name: value.name,
    revision: value.proposalDigest,
    previousRevision: value.baseRevision,
    receiptId: token,
  };
  await reviews.write(`review-${token}`, revision, { ...value, requestId, receipt });
  return receipt;
}
