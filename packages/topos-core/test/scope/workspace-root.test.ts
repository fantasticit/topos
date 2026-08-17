/**
 * **工作空间可以是用户指定的任意文件夹，但日志必须留在 agent 可写范围之外。**
 *
 * 沙箱边界 `scope.root` 从前硬取 `<wsid>/files`；现在它可以是用户自己挑的目录
 * （比如 `~/topos/我的项目`）。可写的那一片跟着用户走，而**会话日志、清单、
 * 产物索引仍留在 `<home>/users/<uid>/workspaces/<id>/`**。
 *
 * ## 这条不变量为什么必须由机制守
 *
 * 日志是整条审计链的根（"会话日志是唯一真相来源"）。它一旦落进 agent 可写的那片
 * 目录，agent 就能改自己的历史——而改过之后没有任何地方看得出来。靠"别把工作空间
 * 指到那儿"这种约定守不住：用户随手指一个父目录就会踩中，且不会有任何提示。
 *
 * 因此指到一个**包含**日志目录的位置必须当场拒绝，而不是接受之后祈祷。
 */
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { createAgentHomeLayout } from '@/scope/home';
import { createWorkspaceScope } from '@/scope/workspace';
import { WorkspaceBoundaryError } from '@/scope/errors';
import { createNodePathResolver } from '@/node/path-resolver';

const layout = createAgentHomeLayout('/tmp/topos-home');
const resolver = createNodePathResolver();

function scopeOf(root?: string) {
  return createWorkspaceScope({
    layout,
    userId: 'u1',
    workspaceId: 'w1',
    resolver,
    ...(root === undefined ? {} : { root }),
  });
}

describe('沙箱边界', () => {
  it('不给就还是 <wsid>/files——现有行为一个字不变', () => {
    const scope = scopeOf();

    expect(scope.root).toContain(path.join('w1', 'files'));
  });

  it('给了就用给的那个——工作空间可以是用户自己的项目文件夹', () => {
    const scope = scopeOf('/tmp/我的项目');

    // 不写死整条路径：`root` 走 realpath（防软链绕过边界），而 macOS 的 /tmp
    // 本身就是软链，写死的话测的就成了"这台机器的 tmp 叫什么"。
    expect(scope.root).toContain('我的项目');
    expect(scope.root).not.toContain('workspaces');
  });

  it('**日志目录仍在 AGENT_HOME 下**，不跟着搬——审计链的根不该由用户的文件夹决定', () => {
    const scope = scopeOf('/tmp/我的项目');

    expect(scope.dir).toContain(path.join('users', 'u1', 'workspaces', 'w1'));
    expect(scope.paths.sessions).toContain(path.join('workspaces', 'w1'));
    // 日志落在可写范围里，agent 就能改自己的历史，且改完看不出来。
    expect(scope.paths.sessions.startsWith(scope.root)).toBe(false);
  });
});

describe('指到一个会把日志圈进去的位置', () => {
  it('直接指到工作区自己的目录——当场拒绝', () => {
    const dir = layout.workspace('u1', 'w1').dir;

    expect(() => scopeOf(dir)).toThrow(WorkspaceBoundaryError);
  });

  it('指到它的父目录——同样拒绝，这才是最容易随手踩中的那种', () => {
    const dir = layout.workspace('u1', 'w1').dir;

    expect(() => scopeOf(path.dirname(dir))).toThrow(WorkspaceBoundaryError);
  });

  it('指到整个 AGENT_HOME——拒绝', () => {
    expect(() => scopeOf('/tmp/topos-home')).toThrow(WorkspaceBoundaryError);
  });

  it('名字只是字符串前缀的兄弟目录不算包含——`w` 不该把 `w1` 圈进去', () => {
    /*
     * **方向很容易写反**：会被 `startsWith` 误伤的是「root 是 dir 的字符串前缀」，
     * 也就是 root 指向 `.../workspaces/w`、而日志目录是 `.../workspaces/w1`。
     * 反过来写（root 更长）两种实现都放行，那条用例一点区分力都没有——
     * 这是实测出来的：把包含判定换成 `startsWith`，它照样全绿。
     */
    const sibling = path.join(path.dirname(layout.workspace('u1', 'w1').dir), 'w');

    expect(() => scopeOf(sibling)).not.toThrow();
  });

  it('工作区目录**之内**的子目录可以——`files` 本来就是缺省值', () => {
    const files = layout.workspace('u1', 'w1').files;

    expect(() => scopeOf(files)).not.toThrow();
  });
});
