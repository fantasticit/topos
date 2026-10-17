import { expect, it } from 'vitest';

import { createCollaborationStore } from '@/store/collaboration-store.js';

it('文件与目录只属于创建账号，检索和分页不泄漏其他账号数据', () => {
  const store = createCollaborationStore(':memory:');
  const owner = store.createAccount('owner@localhost', 'long-secret-owner');
  const other = store.createAccount('other@localhost', 'long-secret-other');
  const folder = store.createFolder(owner.id, null, '产品资料');
  const file = store.uploadFile(
    owner.id,
    folder.id,
    '简报.md',
    'text/markdown',
    '5paH5oql',
    'error',
  );
  expect(store.listFiles(owner.id, { parentId: folder.id }).items).toMatchObject([{ id: file.id }]);
  expect(store.listFiles(other.id, { parentId: null }).items).toEqual([]);
  expect(() => store.listFiles(other.id, { parentId: folder.id })).toThrow();
  expect(() => store.readFile(other.id, file.id)).toThrow();
  expect(() => store.fileContent(other.id, file.id)).toThrow();
  expect(store.listFiles(owner.id, { query: '简报', pageSize: 1 }).total).toBe(1);
  store.close();
});

it('名称检索按字面量处理百分号和下划线', () => {
  const store = createCollaborationStore(':memory:');
  const owner = store.createAccount('owner@localhost', 'long-secret-owner');
  const expected = store.uploadFile(owner.id, null, '100%_方案.txt', 'text/plain', 'aGk=', 'error');
  store.uploadFile(owner.id, null, '100xx方案.txt', 'text/plain', 'aGk=', 'error');
  expect(store.listFiles(owner.id, { query: '%_' }).items.map((file) => file.id)).toEqual([
    expected.id,
  ]);
  store.close();
});

it('同名上传必须明确决定；替换与恢复均追加版本', () => {
  const store = createCollaborationStore(':memory:');
  const owner = store.createAccount('owner@localhost', 'long-secret-owner');
  const first = store.uploadFile(owner.id, null, '方案.txt', 'text/plain', 'b25l', 'error');
  expect(() =>
    store.uploadFile(owner.id, null, '方案.txt', 'text/plain', 'dHdv', 'error'),
  ).toThrow();
  const replaced = store.uploadFile(owner.id, null, '方案.txt', 'text/plain', 'dHdv', 'replace');
  expect(replaced.id).toBe(first.id);
  expect(replaced.version).toBe(2);
  const kept = store.uploadFile(owner.id, null, '方案.txt', 'text/plain', 'dGhyZWU=', 'keepBoth');
  expect(kept.id).not.toBe(first.id);
  expect(kept.name).not.toBe(first.name);
  expect(store.fileVersions(owner.id, first.id).map((version) => version.version)).toEqual([2, 1]);
  expect(store.fileContent(owner.id, first.id, 1).data).toBe('b25l');
  const restored = store.restoreFile(owner.id, first.id, 1);
  expect(restored.version).toBe(3);
  expect(store.fileContent(owner.id, first.id).data).toBe('b25l');
  store.close();
});

it('移动拒绝目录环与目标重名；删除目录同时删除后代', () => {
  const store = createCollaborationStore(':memory:');
  const owner = store.createAccount('owner@localhost', 'long-secret-owner');
  const root = store.createFolder(owner.id, null, '根目录');
  const child = store.createFolder(owner.id, root.id, '子目录');
  const file = store.uploadFile(owner.id, child.id, '说明.txt', 'text/plain', 'aGk=', 'error');
  expect(() => store.updateFile(owner.id, root.id, { parentId: child.id })).toThrow();
  expect(() => store.updateFile(owner.id, child.id, { parentId: child.id })).toThrow();
  const duplicate = store.createFolder(owner.id, null, '另一目录');
  store.createFolder(owner.id, duplicate.id, '子目录');
  expect(() => store.updateFile(owner.id, child.id, { parentId: duplicate.id })).toThrow();
  const moved = store.updateFile(owner.id, file.id, { parentId: root.id, favorite: true });
  expect(moved.parentId).toBe(root.id);
  expect(moved.favorite).toBe(true);
  store.deleteFile(owner.id, root.id);
  expect(() => store.readFile(owner.id, file.id)).toThrow();
  store.close();
});

it('拒绝伪造 base64、超大文件和非法名称', () => {
  const store = createCollaborationStore(':memory:');
  const owner = store.createAccount('owner@localhost', 'long-secret-owner');
  expect(() => store.createFolder(owner.id, null, '../x')).toThrow();
  expect(() => store.uploadFile(owner.id, null, 'x.txt', 'text/plain', '????', 'error')).toThrow();
  expect(() =>
    store.uploadFile(owner.id, null, 'x.txt', 'text/plain', 'YQ=='.repeat(9_000_000), 'error'),
  ).toThrow();
  store.close();
});
