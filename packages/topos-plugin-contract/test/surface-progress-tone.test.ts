import { parseSurfacePlatformRequest } from '@/index.js';
import { expect, it } from 'vitest';
import { validReportField } from '@/surface-report-offsets.js';

const limits = {
  maxHeight: 1000,
  maxCount: 100,
  maxKeyLength: 100,
  maxCaptionLength: 100,
  maxLabelLength: 100,
};
it('进度语义由贡献方声明，公共报告仅接受有限状态', () => {
  expect(validReportField('progressTone', 'warning', limits)).toBe(true);
  expect(validReportField('progressTone', 'neutral', limits)).toBe(true);
  expect(validReportField('progressTone', 'arbitrary', limits)).toBe(false);
});

it('报告通过公开平台请求入口接线，非法进度语义不能进入宿主', () => {
  expect(
    parseSurfacePlatformRequest('surface.report', { progress: 0.9, progressTone: 'warning' })
      ?.input,
  ).toMatchObject({ progressTone: 'warning' });
  expect(parseSurfacePlatformRequest('surface.report', { progressTone: 'arbitrary' })).toBeNull();
});
