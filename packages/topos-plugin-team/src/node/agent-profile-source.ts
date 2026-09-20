import { readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';

import { isSafePathSegment } from '@topos/core';
import { writeFileAtomic } from '@topos/core/extension';

import { parseAgentProfile, serializeAgentProfile, type AgentProfile } from '../agent-profile.js';

const PROFILE_SUFFIX = '.json';

export interface AgentProfileSource {
  list(): Promise<readonly string[]>;
  /**
   * 目录里**读得动的那些**，按标识排序。
   *
   * `agents/` 是用户与历史版本都写得进去的目录：撤掉的「本机发现」在那里留下过
   * `provider: "claude-code"` 的旧名档案，而运行时归一之后解析拒收它
   * （`topos-agent-runtime` D1，且刻意不悄悄迁移）。扫这个目录的调用方有好几处，
   * 漏掉任何一处，用户就在那一处撞上一句内部解析话术、且那一屏没有内容。
   *
   * **`load` 不跟着放宽**：它是点名读一份，删除与编辑走的都是它。让它对读不动的
   * 文件返回 `null`，那份坏档案会变成**删不掉**的——「找不到」与「读不动」在那一侧
   * 是两件事。宽的只有扫目录这一条。
   */
  listProfiles(): Promise<readonly AgentProfile[]>;
  load(id: string): Promise<AgentProfile | null>;
  save(profile: AgentProfile): Promise<void>;
  remove(id: string): Promise<boolean>;
}

export interface NodeAgentProfileSourceOptions {
  readonly dir: string;
}

function fileOf(dir: string, id: string): string | undefined {
  return isSafePathSegment(id) ? path.join(dir, `${id}${PROFILE_SUFFIX}`) : undefined;
}

export function createNodeAgentProfileSource(
  options: NodeAgentProfileSourceOptions,
): AgentProfileSource {
  /*
   * **不走 `this`。** 这个对象是给别人拿去用的接缝，调用方解构一格出来
   * （`const { listProfiles } = source`）在今天完全合法，那时 `this` 是 undefined，
   * 而这一类断法用例里未必碰得到。两个方法各自具名，互相直接引。
   */
  const list = async (): Promise<readonly string[]> => {
    try {
      return (await readdir(options.dir, { withFileTypes: true }))
        .filter((entry) => entry.isFile() && entry.name.endsWith(PROFILE_SUFFIX))
        .map((entry) => entry.name.slice(0, -PROFILE_SUFFIX.length))
        .filter(isSafePathSegment)
        .sort();
    } catch {
      return [];
    }
  };
  const load = async (id: string): Promise<AgentProfile | null> => {
    const file = fileOf(options.dir, id);
    if (file === undefined) {
      return null;
    }
    try {
      return parseAgentProfile(await readFile(file, 'utf8'), id);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        return null;
      }
      throw error;
    }
  };
  return Object.freeze({
    list,
    load,
    async listProfiles(): Promise<readonly AgentProfile[]> {
      const loaded = await Promise.all((await list()).map((id) => load(id).catch(() => null)));
      return loaded.filter((profile): profile is AgentProfile => profile !== null);
    },
    async save(profile: AgentProfile): Promise<void> {
      const file = fileOf(options.dir, profile.id);
      if (file === undefined) {
        throw new Error(`Agent 标识不合法：${profile.id}`);
      }
      const normalized = parseAgentProfile(serializeAgentProfile(profile), profile.id);
      await writeFileAtomic(file, serializeAgentProfile(normalized));
    },
    async remove(id: string): Promise<boolean> {
      const file = fileOf(options.dir, id);
      if (file === undefined) {
        return false;
      }
      try {
        await rm(file);
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return false;
        }
        throw error;
      }
    },
  });
}
