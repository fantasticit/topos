import { expect, it } from 'vitest';
import { parseModelProviders } from '@/model-provider-declaration.js';

const controls = ['sample.detect', 'sample.list', 'sample.pull'];
const provider = {
  kind: 'sample',
  displayName: '示例供应商',
  icon: 'box',
  local: true,
  defaultBaseUrl: 'http://127.0.0.1:1234',
  controls: { detect: controls[0], listModels: controls[1] },
};
it('校验贡献标识、字段、操作归属并拒绝重复种类', () => {
  expect(parseModelProviders([provider], controls)).toEqual([provider]);
  expect(() => parseModelProviders([provider, provider], controls)).toThrow();
  expect(() => parseModelProviders([{ ...provider, local: 'yes' }], controls)).toThrow();
  expect(() => parseModelProviders([provider], [])).toThrow();
  expect(() =>
    parseModelProviders([{ ...provider, defaultBaseUrl: 'file:///tmp' }], controls),
  ).toThrow();
});

it('标准操作声明不必重复配置映射，有歧义或缺必需操作时拒收', () => {
  const declaration = { ...provider, controls: undefined };
  expect(
    parseModelProviders([declaration], ['sample.detect', 'sample.listModels'])[0]?.controls,
  ).toEqual({ detect: 'sample.detect', listModels: 'sample.listModels' });
  expect(() =>
    parseModelProviders([declaration], ['sample.detect', 'other.detect', 'sample.listModels']),
  ).toThrow();
  expect(() => parseModelProviders([declaration], ['sample.detect'])).toThrow();
});
