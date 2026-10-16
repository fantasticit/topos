/*
 * 产物工具用例的工作区夹具：在 `@topos/core/testing` 的 `makeToolContext` 之上，
 * 只补本包独有的一项——`remove`（造出"用户把交付目录里那份删了"这种局面）。
 */
import fs from 'node:fs';
import path from 'node:path';

import { makeToolContext, type ToolContextFixture } from '@topos/core/testing';

export interface Fixture extends ToolContextFixture {
  /** 删掉工作区内的文件（造出"用户把交付目录里那份删了"这种局面）。 */
  remove(relative: string): void;
}

export function makeFixture(name: string): Fixture {
  const base = makeToolContext(name);
  return {
    ...base,
    remove: (relative: string) => fs.rmSync(path.join(base.root, relative), { force: true }),
  };
}
