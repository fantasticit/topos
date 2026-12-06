/**
 * 一轮运行用的传输层：在基础传输层外包一层「失败出处 + 模型组换源」（`model-failover.ts`）。
 *
 * 候选只取模型组里此刻可用（启用、兼容、凭据齐全）的端点成员，按组内顺序排在已选成员之后；
 * 本机客户端不参与换源——它不走端点，换过去等于换了执行方。
 */
import type { ModelTransport } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';
import { createFailoverTransport, type FailoverCandidate } from './model-failover.js';
import { readModelDoc, transportPartsFor } from './model-doc.js';
import { pickModelGroup } from './model-groups.js';
import { readModelSettings } from './model-settings.js';
import { modelSourceSnapshot } from './model-sources.js';
import type { RunSubmit, ToposHost } from './host.js';

type TransportParts = Awaited<ReturnType<ToposHost['requireModel']>>;

async function groupCandidates(
  host: ToposHost,
  submit: RunSubmit,
  parts: TransportParts,
  base: (parts: TransportParts) => ModelTransport,
): Promise<{ title: string; candidates: FailoverCandidate[] } | undefined> {
  const groupId = submit.selectedModel?.groupId;
  if (groupId === undefined) {
    return undefined;
  }
  const docs = host.process.docs;
  const group = (await readModelSettings(docs, host.userId)).groups.find(
    (one) => one.id === groupId,
  );
  if (group === undefined) {
    return undefined;
  }
  const doc = await readModelDoc(docs);
  const candidates: FailoverCandidate[] = [];
  for (const one of pickModelGroup(group, doc).trace) {
    if (one.profileId === parts.profile.id || !['selected', 'standby'].includes(one.reason)) {
      continue;
    }
    const memberParts = await transportPartsFor(docs, one.profileId).catch(() => undefined);
    const source = modelSourceSnapshot(doc, one.profileId);
    if (memberParts === undefined || source === null) {
      continue;
    }
    if (memberParts.profile.protocol === 'local-client') {
      continue;
    }
    candidates.push({
      ...source,
      model: memberParts.profile.remoteModelId,
      transport: base(memberParts),
    });
  }
  return { title: group.name, candidates };
}

export async function runTransportFor(
  host: ToposHost,
  submit: RunSubmit,
  parts: TransportParts,
  base: (parts: TransportParts) => ModelTransport,
  notice: (event: AgentEvent) => void,
): Promise<ModelTransport> {
  const transport = base(parts);
  const source =
    submit.selectedModel?.source ??
    modelSourceSnapshot(await readModelDoc(host.process.docs), parts.profile.id);
  if (source === null) {
    return transport;
  }
  const first: FailoverCandidate = {
    ...source,
    model: parts.profile.remoteModelId,
    transport,
  };
  const group =
    parts.profile.protocol === 'local-client'
      ? undefined
      : await groupCandidates(host, submit, parts, base);
  return createFailoverTransport({
    candidates: [first, ...(group?.candidates ?? [])],
    ...(group === undefined ? {} : { groupTitle: group.title }),
    notice,
  });
}
