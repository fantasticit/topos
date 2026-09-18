import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BRAND_NAME } from '@/shared/lib/brand.js';
import { recipientOf, type ComposerRecipients } from '@/shared/lib/recipient.js';
import type {
  ExternalAgentPort,
  ExternalProfile,
  ExternalTaskView,
  ExternalCheck,
} from '../model/types.js';
import { unavailableReason } from '../model/availability.js';

export function useExternalRecipients(input: {
  port: ExternalAgentPort | undefined;
  workspaceId: string;
  sessionId: string | null;
  tasks: readonly ExternalTaskView[];
  lastInput: { sessionId?: string | undefined; text: string; project?: string | undefined };
  onConfigure: () => void;
}): ComposerRecipients | undefined {
  const { port } = input;
  const scope = JSON.stringify([input.workspaceId, input.sessionId]);
  const request = useMemo(() => ({ port, scope }), [port, scope]);
  const current = useRef(request);
  const fetchToken = useRef(0);
  current.current = request;
  const [profiles, setProfiles] = useState<{
    request: typeof request;
    rows: readonly ExternalProfile[];
    checks: readonly ExternalCheck[];
    status: 'loading' | 'ready' | 'failed';
  }>();
  const [project, setProject] = useState<{ request: typeof request; value: string }>();
  const load = useCallback(() => {
    const token = ++fetchToken.current;
    if (port === undefined) {
      return;
    }
    setProfiles((previous) => ({
      request,
      rows: previous?.request === request ? previous.rows : [],
      checks: previous?.request === request ? previous.checks : [],
      status: 'loading',
    }));
    void port
      .list()
      .then((catalog) => {
        if (current.current === request && fetchToken.current === token) {
          setProfiles({ request, rows: catalog.profiles, checks: catalog.checks, status: 'ready' });
        }
      })
      .catch(() => {
        if (current.current === request && fetchToken.current === token) {
          setProfiles({ request, rows: [], checks: [], status: 'failed' });
        }
      });
  }, [port, request]);
  useEffect(load, [load]);
  if (port === undefined) {
    return undefined;
  }
  const last = input.lastInput.sessionId === input.sessionId ? input.lastInput : undefined;
  const initial = last === undefined ? undefined : recipientOf(last.text);
  const latest = [...input.tasks].sort(
    (a, b) => (b.lastSubmittedAt ?? b.createdAt ?? 0) - (a.lastSubmittedAt ?? a.createdAt ?? 0),
  )[0];
  const rows = profiles?.request === request ? profiles.rows : [];
  return {
    status: profiles?.request === request ? profiles.status : 'loading',
    initial,
    /*
     * **内置那一位排第一。**
     *
     * 它是缺省执行者、永远可用（不依赖本机装没装、登没登录），而"就让象外来干"是这张
     * 表上最常走的一条路。压在几个外部命令行下面，等于让最常用的那一项排在最后。
     */
    options: [
      { id: '', label: BRAND_NAME, aliases: ['topos'] },
      ...rows
        .filter((profile) => profile.enabled && !/[{}|]/u.test(profile.id))
        .map((profile) => ({
          id: profile.id,
          label: profile.name,
          provider: profile.provider,
          unavailableReason: unavailableReason(
            profiles?.checks.find((check) => check.profileId === profile.id),
          ),
        })),
    ],
    project:
      project?.request === request
        ? project.value
        : (last?.project ?? latest?.directory.project ?? ''),
    onProjectChange: (value) => setProject({ request, value }),
    onOpen: load,
    onConfigure: input.onConfigure,
  };
}
