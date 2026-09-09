import { readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';

import { isSafePathSegment } from '@topos/core';
import { writeFileAtomic } from '@topos/core/extension';

import { parseAgentProfile, serializeAgentProfile, type AgentProfile } from '../agent-profile.js';

const PROFILE_SUFFIX = '.json';

export interface AgentProfileSource {
  list(): Promise<readonly string[]>;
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
  return Object.freeze({
    async list(): Promise<readonly string[]> {
      try {
        return (await readdir(options.dir, { withFileTypes: true }))
          .filter((entry) => entry.isFile() && entry.name.endsWith(PROFILE_SUFFIX))
          .map((entry) => entry.name.slice(0, -PROFILE_SUFFIX.length))
          .filter(isSafePathSegment)
          .sort();
      } catch {
        return [];
      }
    },
    async load(id: string): Promise<AgentProfile | null> {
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
