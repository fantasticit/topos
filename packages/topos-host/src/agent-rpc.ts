import { stat } from 'node:fs/promises';
import path from 'node:path';

import { parseExpertConfig } from '@topos/core';
import { parseAgentProfile, type AgentProfile } from '@topos/plugin-team';
import { createNodeAgentProfileSource, probeA2aAgent } from '@topos/plugin-team/node';

import { saveAgentAvatar } from './avatar-upload.js';
import { writeExpert } from './assets.js';
import { BRAND_NAME } from './brand.js';
import { failWorkspace, HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { asRecord, optionalString, requiredString } from './json-rpc.js';
import { teamSourceOf } from './team-source.js';

/*
 * **`agent.local.discover` 已退役**（`topos-agent-runtime` D4）。
 *
 * 它扫一遍本机、填「创建 Agent」那张运行时表。「哪些运行时可用」从此只有一个主人：
 * `external-agent.list` 读出来的那份配置。留着两处扫描，用户在运行时那一档改了
 * Codex 的路径之后，表里会同时站着两条都叫「本机 Codex」的记录。
 */
export const AGENT_METHODS = [
  'agent.list',
  'agent.save',
  'agent.remove',
  'agent.remote.probe',
] as const;

async function teamsUsingExpert(
  workspace: Awaited<ReturnType<ToposHost['workspaceOf']>>,
  expert: string,
): Promise<readonly string[]> {
  const source = teamSourceOf(workspace);
  const names = await source.list();
  const referenced = await Promise.all(
    names.map(async (name) => {
      const team = await source.load(name);
      return team !== null &&
        (team.leader === expert || team.members.some((member) => member.expert === expert))
        ? name
        : undefined;
    }),
  );
  return referenced.filter((name): name is string => name !== undefined);
}

async function removeAgent(
  workspace: Awaited<ReturnType<ToposHost['workspaceOf']>>,
  params: Record<string, unknown>,
): Promise<{ id: string; removed: true }> {
  const id = requiredString(params, 'id');
  const source = sourceOf(workspace);
  const profile = await source.load(id);
  if (profile === null) {
    throw new HostError(
      'AGENT_NOT_FOUND',
      `无法删除 Agent ${id}：配置可能已被移除。请刷新目录后重试。`,
    );
  }
  const references = await teamsUsingExpert(workspace, profile.expert);
  if (references.length > 0) {
    throw new HostError(
      'AGENT_IN_USE',
      `Agent ${profile.displayName} 仍被以下小队使用：${references.join('、')}。请先编辑这些小队并移除该成员，再重试。`,
    );
  }
  /*
   * 读不动的那些当它不在。**这里宁可多留一份专家资产也不该让删除失败**：
   * 一份坏档案把"删掉另一个 Agent"整个挡下来，用户没有任何出路。
   */
  const expertStillUsed = (await source.listProfiles()).some(
    (other) => other.id !== id && other.expert === profile.expert,
  );
  await source.remove(id);
  if (!expertStillUsed) {
    await workspace.process.docs.delete(
      path.join(workspace.scope.paths.experts, `${profile.expert}.json`),
    );
  }
  return { id, removed: true };
}

function sourceOf(workspace: Awaited<ReturnType<ToposHost['workspaceOf']>>) {
  return createNodeAgentProfileSource({ dir: path.join(workspace.scope.paths.dir, 'agents') });
}

function expertModeOf(profile: AgentProfile): 'read-only' | 'workspace-write' {
  return profile.writable ? 'workspace-write' : 'read-only';
}

/**
 * 这份档案落成专家资产时，**工具表里写什么**。
 *
 * `topos` 运行方式下它是真的：那位成员跑在本次装配的工具面上，白名单说了算。
 * **外部 runtime 下一个字都不写**——`claude -p` / `codex exec` / 远程服务带的是
 * 它们自己的工具，Topos 这一侧写下来的任何名字都是虚构的。
 *
 * 而虚构的表有一个真实后果：`resolveExpert` 对认不出的名字是**抛错**不是过滤
 * （`expert/resolve.ts`），于是表里一个 `apply_patch`（Codex 的写入工具名，早期
 * 档案里就有）会让成员**在起跑前**失败——工作项建出来即 `failed`，团长只收到一句
 * "失败"，用户屏幕上连一张卡都没有。
 *
 * 这里此前是一句 `filter(tool => tool !== 'apply_patch')`。那挡得住它自己，
 * 挡不住下一个名字；真正的修法是不再写一份不起作用的表。
 */
function expertToolsOf(profile: AgentProfile): readonly string[] {
  return profile.runtime.kind === 'topos' ? profile.tools : [];
}

/**
 * **一份读不动的档案不许把整张表拖死。**
 *
 * `agents/` 是一个用户与历史版本都写得进去的目录：撤掉的「本机发现」在那里留下过
 * `provider: "claude-code"` 的旧名档案，而运行时归一之后解析按 `LOCAL_AGENT_PROVIDERS`
 * 拒收它（`topos-agent-runtime` D1，且刻意**不**悄悄迁移）。此前这一抛直接送上控制面，
 * 用户打开页面得到的是一句「不支持的本机 Agent：claude-code」——内部解析话术，
 * 而且整页一条 Agent 都没有。
 *
 * 治法与 `run-wiring-team.ts` 的 `memberRuntimesOf` 同一条：**读不动就当它不在**，
 * 这是明确的降级，不是错误。整目录真的读不出来时 `source.list()` 自己返回空表，
 * 与"一份都没有"同形——那一层的语义此前就是这样，这里不改它。
 */
async function listAgents(workspace: Awaited<ReturnType<ToposHost['workspaceOf']>>) {
  return { profiles: await sourceOf(workspace).listProfiles() };
}

/**
 * 工作目录**在保存那一刻就要查得到**。
 *
 * 不查的后果实测过一次同形的：保存看着成功，派活那一刻才炸——而那条失败发生在成员
 * 那一侧、隔着一条通知，用户看到的是"活没干成"，不是"路径写错了"。
 *
 * **只查存在与是不是目录，不查权限**：能不能读由命令行自己那侧说了算，
 * 在这里预判一次只会得到一个可能与事实不符的答案。
 *
 * 事后被删或改名**不在这里管**：那时档案早已保存，由派活那一刻的失败消息说明
 * （`localFailureMessage` 的"没能启动"那一支）。
 */
async function assertWorkdir(profile: AgentProfile): Promise<void> {
  const declared = [
    ...(profile.workdir === undefined ? [] : [profile.workdir]),
    ...(profile.extraDirs ?? []),
  ];
  for (const dir of declared) {
    const found = await stat(dir).catch(() => undefined);
    if (found === undefined || !found.isDirectory()) {
      throw new HostError(
        'AGENT_WORKDIR_MISSING',
        `目录 ${dir} 在本机不存在，或不是一个目录。请确认路径无误，或先在本机创建它。`,
      );
    }
  }
}

async function saveAgent(
  host: ToposHost,
  workspace: Awaited<ReturnType<ToposHost['workspaceOf']>>,
  params: Record<string, unknown>,
) {
  const raw = asRecord(params.profile, 'Agent 档案');
  const id = requiredString(raw, 'id');
  const pending = params.avatar;
  const upload = pending === undefined ? undefined : asRecord(pending, '头像数据');
  const savedAvatar =
    upload === undefined
      ? optionalString(raw, 'avatar')
      : (
          await saveAgentAvatar(
            workspace,
            id,
            requiredString(upload, 'mediaType'),
            requiredString(upload, 'bytes'),
          )
        ).avatar;
  const prepared = { ...raw };
  delete prepared.avatar;
  if (savedAvatar !== undefined) {
    prepared.avatar = savedAvatar;
  }
  /*
   * 头像字节已经进入内容寻址对象库：同一份字节只存一份、不可覆盖，也不在工作区里
   * 形成用户可见孤儿。后续配置校验失败不会破坏旧引用，重试仍得到同一个定位符。
   */
  const profile = parseAgentProfile(JSON.stringify(prepared), id);
  await assertWorkdir(profile);
  const expertBody = `${JSON.stringify(
    {
      name: profile.expert,
      description: profile.description,
      displayName: profile.displayName,
      displayDescription: profile.description,
      tools: expertToolsOf(profile),
      mode: expertModeOf(profile),
    },
    null,
    2,
  )}\n`;
  parseExpertConfig(expertBody, profile.expert);
  await writeExpert(host.process.docs, workspace.scope.paths, profile.expert, expertBody);
  await sourceOf(workspace).save(profile);
  return { profile };
}

async function probeRemote(host: ToposHost, params: Record<string, unknown>) {
  const tokenEnv = optionalString(params, 'bearerTokenEnv');
  const token = tokenEnv === undefined ? undefined : host.env[tokenEnv];
  if (tokenEnv !== undefined && token === undefined) {
    throw new HostError(
      'AGENT_CREDENTIAL_MISSING',
      `无法验证远程 Agent：环境变量 ${tokenEnv} 未设置。请在启动 ${BRAND_NAME} 的环境中设置后重试。`,
    );
  }
  return probeA2aAgent(fetch, requiredString(params, 'agentCardUrl'), token);
}

export async function handleAgent(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const workspace = await host.workspaceOf(
    optionalString(params, 'workspaceId') ?? host.selectedWorkspaceId ?? failWorkspace(),
  );
  if (method === 'agent.list') {
    return listAgents(workspace);
  }
  if (method === 'agent.save') {
    return saveAgent(host, workspace, params);
  }
  if (method === 'agent.remove') {
    return removeAgent(workspace, params);
  }
  return probeRemote(host, params);
}
