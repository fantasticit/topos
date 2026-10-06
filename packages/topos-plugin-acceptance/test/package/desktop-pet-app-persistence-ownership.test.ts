import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const APP_SRC_ROOT = path.join(WORKSPACE_ROOT, 'packages/topos-app/src');

function sourceFiles(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      return sourceFiles(full);
    }
    return /\.(?:ts|tsx)$/u.test(entry) ? [full] : [];
  });
}

describe('桌面宠物 App 偏好所有权', () => {
  it('App 不再发起旧独立运行偏好持久化', () => {
    const forbidden = ['pet-independent', 'onSavePetIndependent'];
    const offenders = sourceFiles(APP_SRC_ROOT).flatMap((file) => {
      const source = readFileSync(file, 'utf8');
      return forbidden
        .filter((symbol) => source.includes(symbol))
        .map((symbol) => `${path.relative(APP_SRC_ROOT, file)}: ${symbol}`);
    });

    expect(offenders).toEqual([]);
  });

  it('App 不再定义独立窗口的 owner 运输字节', () => {
    const ownerLiteral =
      /(['"])(topos\.desktop-pet(?:\.snapshot)?|desktop-pet-visibility-request)\1/gu;
    const offenders = sourceFiles(APP_SRC_ROOT).flatMap((file) => {
      const source = readFileSync(file, 'utf8');
      return [...source.matchAll(ownerLiteral)].map(
        (match) => `${path.relative(APP_SRC_ROOT, file)}: ${match[2]}`,
      );
    });

    expect(offenders).toEqual([]);
  });

  it('App 不再定义桌面宠物 owner control 方法', () => {
    const ownerLiteral = /(['"])desktop-pet\.(?:preferences\.(?:read|write)|pets\.list)\1/gu;
    const offenders = sourceFiles(APP_SRC_ROOT).flatMap((file) => {
      const source = readFileSync(file, 'utf8');
      return [...source.matchAll(ownerLiteral)].map(
        (match) => `${path.relative(APP_SRC_ROOT, file)}: ${match[0]}`,
      );
    });

    expect(offenders).toEqual([]);
  });
});
