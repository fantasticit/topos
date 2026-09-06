import { describe, expect, it } from 'vitest';

import {
  workspaceIdFromName,
  workspaceIdFromPath,
} from '@/features/workspaces/model/workspace-id.js';

describe('从本地路径得到工作区 id', () => {
  it('只用最后一段——完整路径含分隔符，过不了 workspaceId 校验', () => {
    expect(workspaceIdFromPath('/tmp/local-ws')).toBe('local-ws');
    expect(workspaceIdFromPath('C:\\Users\\me\\docs\\proj')).toBe('proj');
  });

  it('尾斜杠和空段不产出非法 id', () => {
    expect(workspaceIdFromPath('/tmp/local-ws/')).toBe('local-ws');
    expect(workspaceIdFromPath('/')).toBeUndefined();
    expect(workspaceIdFromPath('')).toBeUndefined();
  });
});

describe('从名称得到工作区 id', () => {
  it('合法单段可作 id，分隔符和点段不行', () => {
    expect(workspaceIdFromName('  fresh  ')).toBe('fresh');
    expect(workspaceIdFromName('我的项目')).toBe('我的项目');
    expect(workspaceIdFromName('foo/bar')).toBeUndefined();
    expect(workspaceIdFromName('..')).toBeUndefined();
    expect(workspaceIdFromName('')).toBeUndefined();
  });
});
