#!/usr/bin/env node
/**
 * PR 报告门禁（GitHub Actions 必需状态检查的脚本部分）。
 *
 * 判定：PR 当前 head 必须有一条 `sumi pr-report` 评论（`<!-- sumi-pr-report -->` 开头、
 * `<!-- sumi-pr-report-head:<sha> -->` 等于 PR head、结论行「✅ 通过」）；改动触及界面路径时
 * 这条评论必须带附件（真机截图或录屏）。带 `gate-exception` 标签且有一条以「例外理由：」开头的
 * 评论时放行，并把理由与评论作者打进输出。
 *
 * 纯函数（判定）与 I/O（读 GitHub、写提交状态）分开：判定部分由 `check-pr-report.test.ts` 覆盖，
 * I/O 只做取数与透传。
 *
 * 为什么要写提交状态：`issue_comment` 事件触发的工作流运行挂在默认分支上，它的 job 结果
 * 不会成为 PR head 的检查；而 `pr-report` 评论正是在推送**之后**才出现。要让报告评论能解除
 * 阻断，必须把结论作为提交状态（context 见 {@link STATUS_CONTEXT}）贴到 PR head 上。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const STATUS_CONTEXT = 'pr-report-gate';
export const EXCEPTION_LABEL = 'gate-exception';
const REPORT_MARKER = '<!-- sumi-pr-report -->';
const REASON_PREFIX = '例外理由：';
const HEAD_MARKER = /<!-- sumi-pr-report-head:([0-9a-f]{40}) -->/iu;
const PASS_CONCLUSION =
  /^<!-- sumi-pr-report -->\r?\n<!-- sumi-pr-report-head:[0-9a-f]{40} -->\r?\n## sumi 检查报告\r?\n\r?\n(?:- 结论：✅ 通过|> \[!TIP\]\r?\n> \*\*结论：✅ 通过\*\*)(?:\r?\n|$)/iu;
// 只认 GitHub 上传附件（`sumi pr-report --attach` / `gh pr comment --attach` 的产物）。报告正文会把评审理由
// 拼进来，评审者写一个指向仓内初稿 PNG 的 Markdown 图片就能冒充附件，所以 `![](…)` 与 `<video>` 一律不算。
const ATTACHMENT = /github\.com\/user-attachments\//u;

/**
 * 界面路径：与 `control/rubrics/device-acceptance.yaml` A1 的适用范围同一张表。
 * 应用与界面库的整棵 `src/`；插件只算样式、组件与 surface 目录——插件的纯逻辑改动不出现在界面上。
 */
export function touchesInterface(files) {
  return files.some((file) => {
    const normalized = file.replaceAll('\\', '/');
    if (/^packages\/topos-(?:app|ui)\/src\//u.test(normalized)) {
      return true;
    }
    const plugin = /^packages\/topos-plugin-[^/]+\/src\/(.+)$/u.exec(normalized);
    if (!plugin) {
      return false;
    }
    const inside = plugin[1];
    return (
      /\.(?:css|tsx)$/u.test(inside) ||
      inside
        .split('/')
        .slice(0, -1)
        .some((segment) => segment.startsWith('surface'))
    );
  });
}

export function isReport(body) {
  return typeof body === 'string' && body.startsWith(REPORT_MARKER);
}

/** 最新一条报告评论：按创建时间，再按 id。 */
export function latestReport(comments) {
  const reports = comments.filter((item) => isReport(item.body));
  reports.sort((left, right) => {
    const byTime = String(left.createdAt).localeCompare(String(right.createdAt));
    return byTime !== 0 ? byTime : left.id - right.id;
  });
  return reports.at(-1) ?? null;
}

export function reportHeadOf(body) {
  return HEAD_MARKER.exec(body)?.[1]?.toLowerCase() ?? null;
}

export function reportPassed(body) {
  return PASS_CONCLUSION.test(body);
}

export function hasAttachment(body) {
  return ATTACHMENT.test(body);
}

export function exceptionOf(labels, comments) {
  if (!labels.includes(EXCEPTION_LABEL)) {
    return null;
  }
  const reasoned = comments.find(
    (item) => typeof item.body === 'string' && item.body.startsWith(REASON_PREFIX),
  );
  if (!reasoned) {
    return null;
  }
  const reason = reasoned.body.slice(REASON_PREFIX.length).trim();
  return reason ? { reason, author: reasoned.author } : null;
}

function reportProblems(input, report) {
  const command = `node ./node_modules/@fantasticit/sumi/dist/bin.js pr-report ${input.number}`;
  if (!report) {
    return [
      `PR #${input.number} 没有 sumi 检查报告评论。`,
      `下一步：在 PR 分支的工作区运行 ${command}。`,
    ];
  }
  const head = input.head.toLowerCase();
  const bound = reportHeadOf(report.body);
  if (bound !== head) {
    return [
      `报告绑定的提交是 ${bound ? bound.slice(0, 8) : '未知'}，PR 当前 head 是 ${head.slice(0, 8)}，报告已过期。`,
      `下一步：切到 PR 分支并更新到当前 head，运行 ${command}。`,
    ];
  }
  if (!reportPassed(report.body)) {
    return ['报告的结论不是「✅ 通过」。', `下一步：按报告修复后重新推送，再运行 ${command}。`];
  }
  if (touchesInterface(input.files) && !hasAttachment(report.body)) {
    return [
      '本 PR 触及界面路径，但报告评论没有附件（桌面端真机截图或录屏）。',
      `下一步：运行 ${command} --attach <截图或录屏>（亮、暗、窄窗各至少一张，文件名带构建提交短 SHA），规则见 control/rules/ux-design-workflow.md「真机证据」。`,
    ];
  }
  return [];
}

/** 判定入口。input：{ number, head, files, labels, comments }。 */
export function evaluatePrReport(input) {
  const exception = exceptionOf(input.labels, input.comments);
  if (exception) {
    return {
      ok: true,
      exception,
      messages: [
        `例外放行：${exception.reason}（标签 ${EXCEPTION_LABEL}，评论作者 ${exception.author}）。`,
      ],
    };
  }
  const report = latestReport(input.comments);
  const problems = reportProblems(input, report);
  if (problems.length) {
    return { ok: false, exception: null, messages: problems };
  }
  return {
    ok: true,
    exception: null,
    messages: [
      `报告绑定 PR head ${input.head.slice(0, 8)} 且结论通过${touchesInterface(input.files) ? '，界面改动附件已核对' : ''}。`,
    ],
  };
}

export function prNumberOfEvent(event) {
  if (Number.isInteger(event?.pull_request?.number)) {
    return event.pull_request.number;
  }
  if (Number.isInteger(event?.issue?.number) && event.issue.pull_request) {
    return event.issue.number;
  }
  return null;
}

async function github(fetchImpl, token, url) {
  const response = await fetchImpl(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!response.ok) {
    throw new Error(`GitHub API ${url} 返回 ${response.status}`);
  }
  return response.json();
}

async function paginated(fetchImpl, token, url) {
  const items = [];
  for (let page = 1; page <= 20; page += 1) {
    const chunk = await github(fetchImpl, token, `${url}?per_page=100&page=${page}`);
    items.push(...chunk);
    if (chunk.length < 100) {
      break;
    }
  }
  return items;
}

/** 从 GitHub 取判定所需的全部输入。 */
export async function collectPrInput(fetchImpl, { token, repository, number }) {
  const api = `https://api.github.com/repos/${repository}`;
  const pr = await github(fetchImpl, token, `${api}/pulls/${number}`);
  const files = await paginated(fetchImpl, token, `${api}/pulls/${number}/files`);
  const comments = await paginated(fetchImpl, token, `${api}/issues/${number}/comments`);
  return {
    number,
    head: pr.head.sha,
    labels: (pr.labels ?? []).map((label) => label.name),
    files: files.map((file) => file.filename),
    comments: comments.map((item) => ({
      id: item.id,
      body: item.body ?? '',
      createdAt: item.created_at,
      author: item.user?.login ?? '',
    })),
  };
}

export async function postStatus(
  fetchImpl,
  { token, repository, sha, state, description, targetUrl },
) {
  const response = await fetchImpl(`https://api.github.com/repos/${repository}/statuses/${sha}`, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      state,
      context: STATUS_CONTEXT,
      description: description.slice(0, 140),
      ...(targetUrl ? { target_url: targetUrl } : {}),
    }),
  });
  if (!response.ok) {
    throw new Error(`写提交状态失败：${response.status}`);
  }
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  const repository = process.env.GITHUB_REPOSITORY;
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!token || !repository || !eventPath) {
    throw new Error(
      '需要 GITHUB_TOKEN、GITHUB_REPOSITORY 与 GITHUB_EVENT_PATH（在 GitHub Actions 中运行）',
    );
  }
  const number = prNumberOfEvent(JSON.parse(readFileSync(eventPath, 'utf8')));
  if (number === null) {
    process.stdout.write('事件不属于任何 PR，跳过。\n');
    return 0;
  }
  const input = await collectPrInput(fetch, { token, repository, number });
  const outcome = evaluatePrReport(input);
  for (const message of outcome.messages) {
    process.stdout.write(`${message}\n`);
  }
  const runUrl =
    process.env.GITHUB_SERVER_URL && process.env.GITHUB_RUN_ID
      ? `${process.env.GITHUB_SERVER_URL}/${repository}/actions/runs/${process.env.GITHUB_RUN_ID}`
      : undefined;
  await postStatus(fetch, {
    token,
    repository,
    sha: input.head,
    state: outcome.ok ? 'success' : 'failure',
    description: outcome.messages[0] ?? '',
    targetUrl: runUrl,
  });
  return outcome.ok ? 0 : 1;
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}
