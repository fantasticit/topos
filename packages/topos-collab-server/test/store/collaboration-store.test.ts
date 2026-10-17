import { afterEach, expect, it } from 'vitest';

import { createCollaborationStore } from '@/store/collaboration-store.js';

const stores: Array<ReturnType<typeof createCollaborationStore>> = [];
afterEach(() => {
  for (const store of stores.splice(0)) {
    store.close();
  }
});

function setup() {
  const store = createCollaborationStore(':memory:');
  stores.push(store);
  const owner = store.createAccount('owner@localhost', 'long-secret-owner');
  const editor = store.createAccount('editor@localhost', 'long-secret-editor');
  const reader = store.createAccount('reader@localhost', 'long-secret-reader');
  return { store, owner, editor, reader };
}

it('仅允许受邀账号按角色访问页面', () => {
  const { store, owner, editor, reader } = setup();
  const page = store.createPage(owner.id, '方案', { 'index.html': '<h1>初稿</h1>' });
  expect(() => store.readPage(editor.id, page.id)).toThrow();
  store.invite(owner.id, page.id, editor.id, 'editor');
  store.invite(owner.id, page.id, reader.id, 'reader');
  expect(store.readPage(reader.id, page.id).files['index.html']).toMatch(
    /^<h1 data-topos-node-id="[^"]+">初稿<\/h1>$/u,
  );
  expect(store.readPage(reader.id, page.id).role).toBe('reader');
  expect(() =>
    store.commitPage(reader.id, page.id, 1, 'reader-write', { 'index.html': 'x' }),
  ).toThrow();
  expect(
    store.commitPage(editor.id, page.id, 1, 'editor-write', { 'index.html': '编辑' }).version,
  ).toBe(2);
  store.revoke(owner.id, page.id, editor.id);
  expect(() => store.readPage(editor.id, page.id)).toThrow();
});

it('冲突不覆盖当前版本，重复操作只提交一次', () => {
  const { store, owner } = setup();
  const page = store.createPage(owner.id, '方案', { 'index.html': 'v1', 'style.css': 'a' });
  const first = store.commitPage(owner.id, page.id, 1, 'op-1', { 'index.html': 'v2' });
  expect(first.version).toBe(2);
  expect(store.commitPage(owner.id, page.id, 1, 'op-1', { 'index.html': 'v2' })).toEqual(first);
  expect(() => store.commitPage(owner.id, page.id, 1, 'op-2', { 'index.html': 'stale' })).toThrow();
  expect(store.readPage(owner.id, page.id)).toMatchObject({
    version: 2,
    files: { 'index.html': 'v2', 'style.css': 'a' },
  });
});

it('发布指向不可变页面版本，后续草稿编辑不改变已发布内容', () => {
  const { store, owner, editor, reader } = setup();
  const page = store.createPage(owner.id, '方案', { 'index.html': 'v1' });
  store.invite(owner.id, page.id, editor.id, 'editor');
  store.invite(owner.id, page.id, reader.id, 'reader');
  expect(() => store.readPublishedPage(reader.id, page.id)).toThrow();
  expect(() => store.publishPage(editor.id, page.id, 1)).toThrow();
  expect(store.publishPage(owner.id, page.id, 1).version).toBe(1);
  store.commitPage(editor.id, page.id, 1, 'draft-2', { 'index.html': 'v2' });
  expect(store.readPublishedPage(reader.id, page.id)).toMatchObject({
    version: 1,
    files: { 'index.html': 'v1' },
  });
  expect(() => store.publishPage(owner.id, page.id, 1)).toThrow();
  expect(store.publishPage(owner.id, page.id, 2).version).toBe(2);
  expect(store.listPublications(owner.id, page.id).map((item) => item.version)).toEqual([2, 1]);
});

it('评论按节点保存，只有参与者可读写', () => {
  const { store, owner, reader, editor } = setup();
  const page = store.createPage(owner.id, '方案', {
    'index.html': '<p data-topos-node-id="n1">文字</p>',
  });
  store.invite(owner.id, page.id, reader.id, 'reader');
  const thread = store.addComment(reader.id, page.id, 'n1', '请补充依据');
  expect(() => store.addComment(reader.id, page.id, 'missing', '无效位置')).toThrow();
  expect(store.comments(owner.id, page.id)).toMatchObject([{ id: thread.id, nodeId: 'n1' }]);
  store.commitPage(owner.id, page.id, 1, 'remove-node', { 'index.html': '<p>新版</p>' });
  expect(store.comments(reader.id, page.id)).toMatchObject([{ id: thread.id, nodeId: 'n1' }]);
  expect(() => store.comments(editor.id, page.id)).toThrow();
  store.resolveComment(owner.id, page.id, thread.id);
  expect(store.comments(owner.id, page.id)).toMatchObject([{ resolved: true }]);
});

it('口令验证与会话撤销', () => {
  const { store, owner } = setup();
  expect(() => store.login('owner@localhost', 'incorrect')).toThrow();
  const token = store.login('OWNER@localhost', 'long-secret-owner');
  expect(store.authenticate(token)).toBe(owner.id);
  store.logout(token);
  expect(() => store.authenticate(token)).toThrow();
});

it('页面只能访问已绑定数据表，记录按字段增量更新并检查版本', () => {
  const { store, owner, editor, reader } = setup();
  const page = store.createPage(owner.id, '项目', { 'index.html': '<main></main>' });
  store.invite(owner.id, page.id, editor.id, 'editor');
  store.invite(owner.id, page.id, reader.id, 'reader');
  const table = store.createTable(owner.id, page.id, '项目记录', {
    title: 'text',
    done: 'checkbox',
  });
  const record = store.addRecord(editor.id, page.id, table.id, {
    title: { text: '任务' },
    done: { checkbox: false },
  });
  expect(store.listTables(reader.id, page.id)).toMatchObject([{ id: table.id }]);
  expect(store.getRecord(reader.id, page.id, table.id, record.id).properties.title).toEqual({
    text: '任务',
  });
  expect(store.queryRecords(reader.id, page.id, table.id)).toMatchObject([
    { id: record.id, properties: { title: { text: '任务' }, done: { checkbox: false } } },
  ]);
  expect(() =>
    store.addRecord(reader.id, page.id, table.id, { title: { text: '拒绝' } }),
  ).toThrow();
  expect(() =>
    store.addRecord(editor.id, page.id, table.id, { unknown: { text: '拒绝' } }),
  ).toThrow();
  const changed = store.updateRecord(editor.id, page.id, table.id, record.id, 1, {
    done: { checkbox: true },
  });
  expect(changed.version).toBe(2);
  expect(changed.properties.title).toEqual({ text: '任务' });
  const independent = store.updateRecord(editor.id, page.id, table.id, record.id, 1, {
    title: { text: '已改标题' },
  });
  expect(independent.version).toBe(3);
  expect(independent.properties.done).toEqual({ checkbox: true });
  expect(() =>
    store.updateRecord(editor.id, page.id, table.id, record.id, 1, { done: { checkbox: false } }),
  ).toThrow();
});

it('数据表拒绝缺失的 schema 和不符合字段类型的 oneof 值', () => {
  const { store, owner } = setup();
  const page = store.createPage(owner.id, '类型', { 'index.html': '<main></main>' });
  expect(() => store.createTable(owner.id, page.id, '无效', undefined as never)).toThrow();
  const table = store.createTable(owner.id, page.id, '字段', {
    choice: 'select',
    tags: 'multi_select',
    price: 'currency',
    date: 'date',
  });
  expect(() =>
    store.addRecord(owner.id, page.id, table.id, {
      choice: { select: '未定义选项' },
    }),
  ).toThrow();
  expect(() =>
    store.addRecord(owner.id, page.id, table.id, {
      tags: { multi_select: ['有效', 3] },
    } as never),
  ).toThrow();
  expect(() =>
    store.addRecord(owner.id, page.id, table.id, {
      price: { currency: { amount: Number.NaN, currency: 'USD' } },
    }),
  ).toThrow();
  expect(
    store.addRecord(owner.id, page.id, table.id, {
      choice: { select: { opt_id: 'choice-1' } },
      tags: { multi_select: ['一', '二'] },
      price: { currency: { amount: 12, currency: 'USD' } },
      date: { date: '2026-10-16' },
    }).version,
  ).toBe(1);
});

it('仅受邀账号可在页面列表中发现页面，所有者可查看成员', () => {
  const { store, owner, editor, reader } = setup();
  const page = store.createPage(owner.id, '共享方案', { 'index.html': '<main></main>' });
  expect(store.listPages(editor.id)).toEqual([]);
  store.invite(owner.id, page.id, editor.id, 'editor');
  expect(store.listPages(editor.id)).toMatchObject([{ id: page.id, version: 1 }]);
  expect(store.listPages(editor.id)[0]).not.toHaveProperty('files');
  expect(store.listMembers(owner.id, page.id)).toMatchObject([
    { userId: owner.id, role: 'owner' },
    { userId: editor.id, role: 'editor' },
  ]);
  expect(() => store.listMembers(reader.id, page.id)).toThrow();
});

it('未注册邮箱的邀请保持待接受，注册后由受邀账号接受', () => {
  const { store, owner } = setup();
  const page = store.createPage(owner.id, '共享方案', { 'index.html': '<main></main>' });
  const invitation = store.inviteEmail(owner.id, page.id, 'NEW@localhost', 'editor');
  const account = store.createAccount('new@localhost', 'long-secret-new-account');
  expect(() => store.readPage(account.id, page.id)).toThrow();
  expect(store.pendingInvitations(account.id)).toMatchObject([
    { id: invitation.id, pageId: page.id, role: 'editor' },
  ]);
  store.acceptInvitation(account.id, invitation.id);
  expect(store.readPage(account.id, page.id).id).toBe(page.id);
  expect(store.pendingInvitations(account.id)).toEqual([]);
});

it('所有者可撤销待接受邀请，受邀账号不能再凭旧邀请加入', () => {
  const { store, owner, editor } = setup();
  const page = store.createPage(owner.id, '共享方案', { 'index.html': '<main></main>' });
  const invitation = store.inviteEmail(owner.id, page.id, 'NEW@localhost', 'editor');
  const account = store.createAccount('new@localhost', 'long-secret-new-account');
  expect(store.pageInvitations(owner.id, page.id)).toMatchObject([{ id: invitation.id }]);
  expect(() => store.pageInvitations(editor.id, page.id)).toThrow();
  expect(() => store.revokeInvitation(editor.id, page.id, invitation.id)).toThrow();
  store.revokeInvitation(owner.id, page.id, invitation.id);
  expect(store.pageInvitations(owner.id, page.id)).toEqual([]);
  expect(() => store.acceptInvitation(account.id, invitation.id)).toThrow();
  expect(() => store.readPage(account.id, page.id)).toThrow();
});

it('移除成员时同步取消该邮箱的待接受邀请', () => {
  const { store, owner, editor } = setup();
  const page = store.createPage(owner.id, '共享方案', { 'index.html': '<main></main>' });
  store.invite(owner.id, page.id, editor.id, 'editor');
  const invitation = store.inviteEmail(owner.id, page.id, editor.email, 'reader');
  store.revoke(owner.id, page.id, editor.id);
  expect(() => store.acceptInvitation(editor.id, invitation.id)).toThrow();
  expect(() => store.readPage(editor.id, page.id)).toThrow();
});

it('成员降权时旧邀请失效，不能自行恢复编辑权限', () => {
  const { store, owner, editor } = setup();
  const page = store.createPage(owner.id, '共享方案', { 'index.html': '<main></main>' });
  store.invite(owner.id, page.id, editor.id, 'editor');
  const invitation = store.inviteEmail(owner.id, page.id, editor.email, 'editor');
  store.invite(owner.id, page.id, editor.id, 'reader');
  expect(store.readPage(editor.id, page.id).role).toBe('reader');
  expect(() => store.acceptInvitation(editor.id, invitation.id)).toThrow();
  expect(store.readPage(editor.id, page.id).role).toBe('reader');
});

it('页面历史可逐版读取，旧版本不会被新提交覆盖', () => {
  const { store, owner } = setup();
  const page = store.createPage(owner.id, '方案', { 'index.html': '初稿' });
  store.commitPage(owner.id, page.id, 1, 'revision-2', { 'index.html': '修订稿' });
  expect(store.listVersions(owner.id, page.id).map((version) => version.version)).toEqual([2, 1]);
  expect(store.readVersion(owner.id, page.id, 1).files['index.html']).toBe('初稿');
  expect(store.readPage(owner.id, page.id).files['index.html']).toBe('修订稿');
});

it('从资料库文件创建的页面保留来源标识且原文件不参与后续写入', () => {
  const { store, owner } = setup();
  const page = store.createPage(owner.id, '报告', { 'index.html': '原文' }, 'artifact-1');
  store.commitPage(owner.id, page.id, 1, 'edit-1', { 'index.html': '新文' });
  expect(store.readPage(owner.id, page.id).sourceArtifactId).toBe('artifact-1');
  expect(store.readVersion(owner.id, page.id, 1).files['index.html']).toBe('原文');
  expect(store.readVersion(owner.id, page.id, 1).sourceArtifactId).toBe('artifact-1');
});
