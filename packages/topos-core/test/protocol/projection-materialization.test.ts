import { describe, expect, it } from 'vitest';

import { modelProjectionOf, uiPresentationOf } from '@/protocol/projection-materialization';
import { DISPLAY_FILE_STATUSES, DISPLAY_MARKS } from '@/protocol/presentation';

describe('持久投影协议', () => {
  it('闭合解析四种模型操作与明确 none，并忽略同主版本的未知次要字段', () => {
    const operations = [
      { kind: 'system', content: [{ kind: 'text', text: 'system' }] },
      { kind: 'message', role: 'assistant', content: [{ kind: 'text', text: 'answer' }] },
      {
        kind: 'replace',
        role: 'user',
        replacesThroughSeq: 2,
        audience: { runId: 'run-1' },
        content: [{ kind: 'text', text: 'summary' }],
      },
      { kind: 'slot', slot: 'context', role: 'user', content: [] },
    ] as const;

    expect(
      operations.map((operation) =>
        modelProjectionOf({ version: 1, kind: 'operation', operation, futureMinor: true }),
      ),
    ).toEqual(operations.map((operation) => ({ version: 1, kind: 'operation', operation })));
    expect(modelProjectionOf({ version: 1, kind: 'none' })).toEqual({ version: 1, kind: 'none' });
    expect(modelProjectionOf({ version: 2, kind: 'none' })).toBeUndefined();
    expect(modelProjectionOf({ version: 1, kind: 'future' })).toBeUndefined();
  });

  it('复用既有 descriptor，并闭合解析 surface-instance 与 none', () => {
    const descriptor = { title: '记录', blocks: [{ kind: 'text', text: '正文' }] } as const;
    const surface = {
      version: 1,
      kind: 'surface-instance',
      surfaceId: 'fixture.surface',
      schemaVersion: 3,
      payloadRef: { kind: 'inline', digest: 'a'.repeat(64) },
      fallback: descriptor,
    } as const;

    expect(uiPresentationOf({ version: 1, kind: 'descriptor', descriptor })).toEqual({
      version: 1,
      kind: 'descriptor',
      descriptor,
    });
    expect(uiPresentationOf(surface)).toEqual(surface);
    expect(uiPresentationOf({ ...surface, schemaVersion: 0 })).toBeUndefined();
    expect(uiPresentationOf({ version: 1, kind: 'none' })).toEqual({ version: 1, kind: 'none' });
    expect(
      uiPresentationOf({ ...surface, payloadRef: { kind: 'path', path: '/tmp/x' } }),
    ).toBeUndefined();
    expect(
      uiPresentationOf({
        version: 1,
        kind: 'descriptor',
        descriptor: { title: '畸形', blocks: [{ kind: 'script', source: 'run()' }] },
      }),
    ).toBeUndefined();
    expect(
      uiPresentationOf({
        version: 1,
        kind: 'descriptor',
        descriptor: { title: '未知字段', executable: true },
      }),
    ).toBeUndefined();
  });
});

describe('封存描述符的键控与吸收字段（G2 / U6）', () => {
  const sealed = (descriptor: Record<string, unknown>) =>
    uiPresentationOf({ version: 1, kind: 'descriptor', descriptor });

  it('合法的 key、absorbsToolCallId 原样封存', () => {
    const descriptor = {
      title: '合成卡片',
      key: 'board-1',
      absorbsToolCallId: 'call-1',
    };

    expect(sealed(descriptor)).toEqual({ version: 1, kind: 'descriptor', descriptor });
  });

  it.each([
    ['key 不是字符串', { key: 3 }],
    ['key 为空', { key: '' }],
    ['absorbsToolCallId 为空', { absorbsToolCallId: '' }],
  ])('非法字段（%s）整份描述符拒收', (_label, extra) => {
    expect(sealed({ title: '合成卡片', ...extra })).toBeUndefined();
  });
});

describe('条目标记与活动摘要（U6 mark / U7 activity，design §23.9）', () => {
  const sealed = (descriptor: Record<string, unknown>) =>
    uiPresentationOf({ version: 1, kind: 'descriptor', descriptor });
  const items = (...entries: readonly Record<string, unknown>[]) => ({
    blocks: [{ kind: 'items', items: entries }],
  });

  it('闭集里的六个标记、≤2 枚标签、焦点与条目键原样封存', () => {
    const descriptor = {
      title: '清单',
      ...items(
        ...DISPLAY_MARKS.map((mark) => ({ label: mark, mark })),
        {
          label: '带标签',
          tags: ['派生运行', { label: '等待审批', tone: 'amber' }],
          focused: true,
        },
        { label: '带键', key: 'item:w1' },
      ),
    };

    expect(DISPLAY_MARKS).toEqual(['done', 'running', 'pending', 'blocked', 'failed', 'stopped']);
    expect(sealed(descriptor)).toEqual({ version: 1, kind: 'descriptor', descriptor });
  });

  it('活动摘要、身份章种子、关联键与活动放置原样封存', () => {
    const descriptor = {
      title: '复核安装包签名',
      placement: 'activity',
      avatar: { seed: 'researcher' },
      correlation: { key: 'w-3' },
      activity: {
        kindLabel: '条目',
        status: 'blocked',
        statusLabel: '受阻',
        progress: { done: 2, total: 5 },
        detail: '需先完成「核对三份发布说明的版本号」',
        tags: ['后台作业', { label: '等待审批', tone: 'amber' }],
        waitingLabel: '等待复核',
      },
    };

    expect(sealed(descriptor)).toEqual({ version: 1, kind: 'descriptor', descriptor });
  });

  it('身份章可带图标种子：色调与图标各取一颗种子，原样封存', () => {
    const descriptor = { title: '复核', avatar: { seed: '阿岚', iconSeed: 'researcher' } };
    expect(sealed(descriptor)).toEqual({ version: 1, kind: 'descriptor', descriptor });
  });

  it('卡级状态取同一个六值闭集，与活动摘要各自封存、互不替代', () => {
    for (const status of DISPLAY_MARKS) {
      const descriptor = { title: '历史卡', status, state: '终态' };
      expect(sealed(descriptor)).toEqual({ version: 1, kind: 'descriptor', descriptor });
    }
    const both = {
      title: '实时卡',
      status: 'done',
      activity: { kindLabel: '合成', status: 'running' },
    };
    expect(sealed(both)).toEqual({ version: 1, kind: 'descriptor', descriptor: both });
  });

  it.each([
    ['卡级状态在闭集外', { status: 'verifying' }],
    ['卡级状态不是字符串', { status: 1 }],
    ['闭集外的标记', items({ label: '一', mark: 'verifying' })],
    ['三枚标签', items({ label: '一', tags: ['a', 'b', 'c'] })],
    ['焦点不是布尔', items({ label: '一', focused: 'yes' })],
    ['条目仍用旧的单枚 tag', items({ label: '一', tag: '旧' })],
    ['活动缺类别词', { activity: { status: 'running' } }],
    ['活动状态在闭集外', { activity: { kindLabel: '合成', status: 'verifying' } }],
    ['活动带插件色调', { activity: { kindLabel: '合成', tone: 'rose' } }],
    ['活动三枚标签', { activity: { kindLabel: '合成', tags: ['a', 'b', 'c'] } }],
    ['进度分子大于分母', { activity: { kindLabel: '合成', progress: { done: 5, total: 3 } } }],
    ['进度分母为 0', { activity: { kindLabel: '合成', progress: { done: 0, total: 0 } } }],
    ['进度不是整数', { activity: { kindLabel: '合成', progress: { done: 0.5, total: 1 } } }],
    ['身份章种子为空', { avatar: { seed: '' } }],
    ['图标种子为空', { avatar: { seed: 'a', iconSeed: '' } }],
    ['身份章带未知字段', { avatar: { seed: 'a', tone: 'rose' } }],
    ['关联键为空', { correlation: { key: '' } }],
    ['放置不在闭集内', { placement: 'sidebar' }],
    ['等待措辞不是字符串', { activity: { kindLabel: '合成', waitingLabel: 1 } }],
    /*
     * 实时卡实例（design §23.22）只活在实时帧上：会话日志里不落界面实例，重开会话不出现，
     * 插件停用后也不会有一份等着被别的界面打开的载荷——封存一律拒收这一格。
     */
    ['实时卡实例', { key: 'k', instance: { surface: 'cards', payload: {} } }],
  ])('非法字段（%s）整份描述符拒收', (_label, extra) => {
    expect(sealed({ title: '合成卡片', ...extra })).toBeUndefined();
  });
});

describe('文件块（U14，硬切 C3b）', () => {
  const sealed = (descriptor: Record<string, unknown>) =>
    uiPresentationOf({ version: 1, kind: 'descriptor', descriptor });
  const files = (...entries: readonly Record<string, unknown>[]) => ({
    blocks: [{ kind: 'files', files: entries }],
  });

  it('标识、名称、大小、类型、定位符、状态与取代关系原样封存', () => {
    const descriptor = {
      title: '合成文件',
      ...files(
        { id: 'f1', name: 'a.txt' },
        {
          id: 'f2',
          name: 'b.png',
          bytes: 0,
          mediaType: 'image/png',
          locator: 'opaque://f2',
          status: 'current',
          replaces: 'f1',
        },
        { id: 'f3', name: 'c.md', status: 'superseded' },
      ),
    };

    expect(DISPLAY_FILE_STATUSES).toEqual(['current', 'superseded']);
    expect(sealed(descriptor)).toEqual({ version: 1, kind: 'descriptor', descriptor });
  });

  it.each([
    ['缺标识', files({ name: 'a.txt' })],
    ['名称为空', files({ id: 'f1', name: '' })],
    ['大小为负', files({ id: 'f1', name: 'a', bytes: -1 })],
    ['大小不是整数', files({ id: 'f1', name: 'a', bytes: 1.5 })],
    ['状态在闭集外', files({ id: 'f1', name: 'a', status: 'deleted' })],
    ['取代目标为空', files({ id: 'f1', name: 'a', replaces: '' })],
    ['带下载地址', files({ id: 'f1', name: 'a', url: 'http://127.0.0.1/a' })],
    ['块上多一格', { blocks: [{ kind: 'files', files: [], title: '多' }] }],
  ])('非法文件块（%s）整份描述符拒收', (_label, extra) => {
    expect(sealed({ title: '合成卡片', ...extra })).toBeUndefined();
  });
});

it('正文脚注位置经封存保留，与活动面板及过程卡区分', () => {
  const descriptor = { title: '测试脚注', placement: 'footer' };
  expect(uiPresentationOf({ version: 1, kind: 'descriptor', descriptor })).toEqual({
    version: 1,
    kind: 'descriptor',
    descriptor,
  });
});
