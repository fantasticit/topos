import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  evaluatePrReport,
  exceptionOf,
  hasAttachment,
  latestReport,
  prNumberOfEvent,
  reportHeadOf,
  reportPassed,
  touchesInterface,
  type PrComment,
} from './check-pr-report.mjs';

const head = 'a'.repeat(40);
const other = 'b'.repeat(40);
const sampleReport = readFileSync(
  path.resolve(import.meta.dirname, 'fixtures/pr-report-374.txt'),
  'utf8',
);

function report(sha: string, conclusion = '✅ 通过', extra = ''): string {
  return [
    '<!-- sumi-pr-report -->',
    `<!-- sumi-pr-report-head:${sha} -->`,
    '## sumi 检查报告',
    '',
    `- 结论：${conclusion}`,
    '- 范围：x',
    extra,
  ].join('\n');
}

function comment(
  body: string,
  id: number,
  login = 'bot',
  createdAt = `2026-10-27T10:00:0${id}Z`,
): PrComment {
  return { id, body, createdAt, author: login };
}

describe('界面路径判定', () => {
  test('应用、界面库与插件的样式、组件、surface 目录算界面', () => {
    expect(touchesInterface(['packages/topos-app/src/features/x/Pane.tsx'])).toBe(true);
    expect(touchesInterface(['packages/topos-ui/src/button/button.css'])).toBe(true);
    expect(touchesInterface(['packages/topos-plugin-wiki/src/ui/page.module.css'])).toBe(true);
    expect(touchesInterface(['packages/topos-plugin-wiki/src/ui/Page.tsx'])).toBe(true);
    expect(touchesInterface(['packages/topos-plugin-mcp/src/surfaces/servers.ts'])).toBe(true);
    expect(touchesInterface(['packages/topos-plugin-mcp/src/surface/index.ts'])).toBe(true);
  });

  test('核心、宿主、插件的纯逻辑与测试不算界面', () => {
    expect(touchesInterface(['packages/topos-core/src/loop/run.ts'])).toBe(false);
    expect(touchesInterface(['packages/topos-host/src/errors.ts'])).toBe(false);
    expect(touchesInterface(['packages/topos-plugin-wiki/src/store.ts'])).toBe(false);
    expect(touchesInterface(['packages/topos-app/test/features/x/pane.test.tsx'])).toBe(false);
    expect(touchesInterface(['packages/topos-ui/README.md'])).toBe(false);
    expect(touchesInterface(['tools/check-pr-report.mjs', 'control/rules/x.md'])).toBe(false);
    expect(touchesInterface([])).toBe(false);
  });
});

describe('报告评论解析', () => {
  test('真实全文报告绑定当前 head 且带附件时放行', () => {
    const reportHead = reportHeadOf(sampleReport);
    expect(reportHead).not.toBeNull();
    expect(
      evaluatePrReport({
        number: 374,
        head: reportHead!,
        files: ['packages/topos-app/src/features/x/Pane.tsx'],
        labels: [],
        comments: [comment(sampleReport, 1)],
      }).ok,
    ).toBe(true);
  });

  test('提示框中的失败或警告结论不能放行', () => {
    for (const [alert, conclusion] of [
      ['CAUTION', '❌ 未通过'],
      ['WARNING', '⚠️ 警告'],
    ]) {
      const body = sampleReport
        .replace('> [!TIP]', `> [!${alert}]`)
        .replace('> **结论：✅ 通过**', `> **结论：${conclusion}**`);
      expect(reportPassed(body)).toBe(false);
    }
  });

  test('正式结论失败时正文引用通过结论也不能放行', () => {
    const body = sampleReport.replace('> **结论：✅ 通过**', '> **结论：❌ 未通过**');
    const outcome = evaluatePrReport({
      number: 374,
      head: reportHeadOf(body)!,
      files: ['packages/topos-app/src/features/x/Pane.tsx'],
      labels: [],
      comments: [comment(`${body}\n\n> [!TIP]\n> **结论：✅ 通过**`, 1)],
    });
    expect(outcome.ok).toBe(false);
  });

  test('取最新一条报告评论，忽略非报告评论', () => {
    const comments = [comment(report(other), 1), comment('普通评论', 2), comment(report(head), 3)];
    expect(latestReport(comments)?.id).toBe(3);
    expect(latestReport([comment('x', 1)])).toBeNull();
  });

  test('报告 head 与结论行', () => {
    expect(reportHeadOf(report(head))).toBe(head);
    expect(reportHeadOf('<!-- sumi-pr-report -->\nnothing')).toBeNull();
    expect(reportPassed(report(head))).toBe(true);
    expect(reportPassed(report(head, '❌ 未通过'))).toBe(false);
    expect(reportPassed(report(head, '⊘ 受阻'))).toBe(false);
  });

  test('附件判定：只认 GitHub 上传附件，Markdown 图片与视频标签不算', () => {
    expect(hasAttachment('看 https://github.com/user-attachments/assets/abc')).toBe(true);
    expect(hasAttachment('![](https://x/y.png)')).toBe(false);
    expect(hasAttachment('![暗色](https://raw.githubusercontent.com/o/r/b/assets/draft.png)')).toBe(
      false,
    );
    expect(hasAttachment('<video src="https://x/y.mp4"></video>')).toBe(false);
    expect(hasAttachment('纯文字 https://github.com/fantasticit/topos/pull/1')).toBe(false);
  });

  test('界面路径表与准则、规则正文是同一份（防漂移）', () => {
    const rubric = readFileSync(
      path.resolve(import.meta.dirname, '../control/rubrics/device-acceptance.yaml'),
      'utf8',
    );
    const rule = readFileSync(
      path.resolve(import.meta.dirname, '../control/rules/ux-design-workflow.md'),
      'utf8',
    );
    for (const text of [rubric, rule]) {
      expect(text).toContain('packages/topos-app/src');
      expect(text).toContain('packages/topos-ui/src');
      expect(text).toContain('surface');
    }
    expect(touchesInterface(['packages/topos-app/src/x.ts'])).toBe(true);
    expect(touchesInterface(['packages/topos-ui/src/x.css'])).toBe(true);
    expect(touchesInterface(['packages/topos-plugin-x/src/surface/y.ts'])).toBe(true);
    expect(touchesInterface(['packages/topos-plugin-x/src/y.tsx'])).toBe(true);
    expect(touchesInterface(['packages/topos-plugin-x/src/y.ts'])).toBe(false);
  });

  test('例外：标签加「例外理由：」评论', () => {
    const comments = [comment('例外理由：Windows 机器今天不可用', 5, 'alice')];
    expect(exceptionOf(['gate-exception'], comments)).toEqual({
      reason: 'Windows 机器今天不可用',
      author: 'alice',
    });
    expect(exceptionOf([], comments)).toBeNull();
    expect(exceptionOf(['gate-exception'], [comment('没有理由', 6)])).toBeNull();
    expect(exceptionOf(['gate-exception'], [comment('例外理由：   ', 7)])).toBeNull();
  });
});

describe('正式结论的边界', () => {
  test('提示框结论未通过时，正文伪造旧版通过行不能放行', () => {
    const body = sampleReport.replace('> **结论：✅ 通过**', '> **结论：❌ 未通过**');
    expect(reportPassed(`${body}\n- 结论：✅ 通过`)).toBe(false);
  });

  test('报告正文后重复完整报告头和通过结论不能放行', () => {
    const body = sampleReport.replace('> **结论：✅ 通过**', '> **结论：❌ 未通过**');
    expect(reportPassed(`${body}\n${sampleReport}`)).toBe(false);
  });

  test('正式通过结论行后附加待复核文字不能放行', () => {
    expect(
      reportPassed(sampleReport.replace('> **结论：✅ 通过**', '> **结论：✅ 通过**（待复核）')),
    ).toBe(false);
  });
});

describe('门禁判定', () => {
  const base = { head, labels: [] as string[], files: ['packages/topos-core/src/a.ts'] };

  test('缺少报告时失败并指出命令', () => {
    const outcome = evaluatePrReport({ ...base, number: 7, comments: [] });
    expect(outcome.ok).toBe(false);
    expect(outcome.messages.join('\n')).toContain('pr-report 7');
  });

  test('报告绑定旧 head 时失败', () => {
    const outcome = evaluatePrReport({ ...base, number: 7, comments: [comment(report(other), 1)] });
    expect(outcome.ok).toBe(false);
    expect(outcome.messages.join('\n')).toContain(other.slice(0, 8));
  });

  test('结论不是通过时失败', () => {
    const outcome = evaluatePrReport({
      ...base,
      number: 7,
      comments: [comment(report(head, '❌ 未通过'), 1)],
    });
    expect(outcome.ok).toBe(false);
  });

  test('非界面改动：报告绑定当前 head 且通过即放行', () => {
    const outcome = evaluatePrReport({ ...base, number: 7, comments: [comment(report(head), 1)] });
    expect(outcome.ok).toBe(true);
  });

  test('界面改动：报告必须带附件', () => {
    const files = ['packages/topos-app/src/features/x/Pane.tsx'];
    const without = evaluatePrReport({
      ...base,
      files,
      number: 7,
      comments: [comment(report(head), 1)],
    });
    expect(without.ok).toBe(false);
    expect(without.messages.join('\n')).toContain('--attach');
    const withAttachment = evaluatePrReport({
      ...base,
      files,
      number: 7,
      comments: [
        comment(
          report(head, '✅ 通过', '![亮色](https://github.com/user-attachments/assets/1)'),
          1,
        ),
      ],
    });
    expect(withAttachment.ok).toBe(true);
  });

  test('例外标签与理由评论放行并记录作者', () => {
    const outcome = evaluatePrReport({
      ...base,
      number: 7,
      labels: ['gate-exception'],
      comments: [comment('例外理由：紧急修复，真机在合入后补', 2, 'alice')],
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.exception).toEqual({ reason: '紧急修复，真机在合入后补', author: 'alice' });
    expect(outcome.messages.join('\n')).toContain('alice');
  });

  test('只有标签没有理由评论不放行', () => {
    const outcome = evaluatePrReport({
      ...base,
      number: 7,
      labels: ['gate-exception'],
      comments: [],
    });
    expect(outcome.ok).toBe(false);
  });
});

describe('事件解析', () => {
  test('pull_request 与 issue_comment 事件都能取到 PR 号', () => {
    expect(prNumberOfEvent({ pull_request: { number: 12 } })).toBe(12);
    expect(prNumberOfEvent({ issue: { number: 13, pull_request: { url: 'x' } } })).toBe(13);
    expect(prNumberOfEvent({ issue: { number: 14 } })).toBeNull();
    expect(prNumberOfEvent({})).toBeNull();
  });
});
