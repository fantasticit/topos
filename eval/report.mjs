#!/usr/bin/env node
/**
 * 把 `results/` 下的结果文件聚合成 markdown 对照表（tasks 5.1）。
 *
 * ## 取中位数，不取平均
 *
 * 端点会抖（本仓库实测遇到过十几分钟的连接重置窗口），一次异常慢的运行能把平均值
 * 拉高一倍，而它讲的是网络的故事、不是 harness 的故事。中位数对这种单点异常不敏感。
 *
 * ## 通过率与终止原因分开列
 *
 * 两者不是一回事：一次撞上轮数上限的运行**已经在通过率里被算作失败**，但只看通过率
 * 讲不出"它是没做对，还是根本没做完"。终止原因那一列回答的正是后者。
 *
 * 用法：
 *   node eval/report.mjs                 # 打到标准输出
 *   node eval/report.mjs --out eval/summary.md
 */
import fs from 'node:fs';
import path from 'node:path';

import { EVAL_ROOT } from './lib/workspace.mjs';

function loadResults() {
  const dir = path.join(EVAL_ROOT, 'results');
  if (!fs.existsSync(dir)) {
    return [];
  }
  const records = [];
  for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.jsonl'))) {
    for (const line of fs.readFileSync(path.join(dir, file), 'utf8').split('\n')) {
      if (line.trim() !== '') {
        records.push(JSON.parse(line));
      }
    }
  }
  return records;
}

function median(values) {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function groupBy(records, keyOf) {
  const table = new Map();
  for (const record of records) {
    const key = keyOf(record);
    const bucket = table.get(key) ?? [];
    bucket.push(record);
    table.set(key, bucket);
  }
  return table;
}

const armOf = (record) => `${record.engine} / ${record.group}`;

function numbers(records, field) {
  return records.map((record) => record[field]).filter((value) => typeof value === 'number');
}

function distribution(records, keyOf) {
  const counts = groupBy(records, keyOf);
  return [...counts.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([key, bucket]) => `${key} ${bucket.length}`)
    .join('，');
}

const stopReasons = (records) => distribution(records, (record) => record.stopReason);

/**
 * 退出码分布**单列一栏**。
 *
 * 终止原因是 harness 内部的说法，退出码是它对外的那句话——两者对不上正是最要命的
 * 那类缺陷（把伪成功报成 0）。而且这一栏还回答一个覆盖问题：**码 3 这次到底被
 * 触发过没有**。没有进程边界的那一臂如实显示 `null`，不补一个反推出来的码。
 */
const exitCodes = (records) => distribution(records, (record) => String(record.exitCode));

function armRow(arm, records) {
  const passed = records.filter((record) => record.passed).length;
  return [
    arm,
    `${passed}/${records.length}（${Math.round((passed / records.length) * 100)}%）`,
    median(numbers(records, 'wallMs')),
    median(numbers(records, 'turns')),
    median(numbers(records, 'inputTokens')),
    median(numbers(records, 'outputTokens')),
    median(numbers(records, 'cacheReadTokens')),
    median(numbers(records, 'thinkingChars')),
    stopReasons(records),
    exitCodes(records),
  ];
}

function table(header, rows) {
  const head = `| ${header.join(' | ')} |`;
  const rule = `| ${header.map(() => '---').join(' | ')} |`;
  const body = rows.map((row) => `| ${row.map((cell) => String(cell ?? '—')).join(' | ')} |`);
  return [head, rule, ...body].join('\n');
}

/** 各臂总览。**每一列都是中位数**，通过率除外。 */
function overview(records) {
  const arms = [...groupBy(records, armOf).entries()].sort((a, b) => a[0].localeCompare(b[0]));
  return table(
    [
      '引擎 / 组',
      '通过率',
      '墙钟中位数(ms)',
      '轮数',
      '入 token',
      '出 token',
      '缓存读',
      '思考字数',
      '终止原因分布',
      '退出码分布',
    ],
    arms.map(([arm, bucket]) => armRow(arm, bucket)),
  );
}

/**
 * 逐例通过矩阵。
 *
 * 总览上两条引擎打平，逐例矩阵却可能显示它们**输在完全不同的用例上**——
 * 那是"分数一样"与"能力一样"的差别，而只看总览永远看不见。
 */
function perCase(records) {
  const arms = [...new Set(records.map(armOf))].sort();
  const cases = [...new Set(records.map((record) => record.caseId))].sort();
  const rows = cases.map((caseId) => {
    const of = records.filter((record) => record.caseId === caseId);
    // 期望终止原因不是 `ok` 的用例必须在表上自报家门：它那一格的「通过」
    // 指的是**以正确的原因被截断**，不是「做完了」。不写出来会被读反。
    const expect = of[0]?.expectStop ?? 'ok';
    const form = `${of[0]?.form ?? ''}${expect === 'ok' ? '' : `（期望 ${expect}）`}`;
    return [
      caseId,
      form,
      ...arms.map((arm) => {
        const bucket = of.filter((record) => armOf(record) === arm);
        if (bucket.length === 0) {
          return '—';
        }
        return `${bucket.filter((record) => record.passed).length}/${bucket.length}`;
      }),
    ];
  });
  return table(['用例', '形态', ...arms], rows);
}

/** 失败原因清点：同一条 check 反复失败，说明的是能力短板，不是运气。 */
function failures(records) {
  const counts = new Map();
  for (const record of records.filter((item) => !item.passed)) {
    for (const reason of record.failed) {
      const type = reason.split(':')[0];
      const key = `${armOf(record)} · ${type}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    if (record.failed.length === 0) {
      const key = `${armOf(record)} · 仅终止原因（${record.stopReason}）`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const rows = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([key, count]) => [key, count]);
  return rows.length === 0 ? '（无失败）' : table(['引擎 / 组 · 失败的 check', '次数'], rows);
}

function main() {
  const records = loadResults();
  if (records.length === 0) {
    console.error('results/ 下没有任何结果文件。先跑 node eval/run.mjs。');
    process.exitCode = 1;
    return;
  }
  const text = [
    '## 总览',
    '',
    overview(records),
    '',
    '## 逐例通过（通过次数/总次数）',
    '',
    perCase(records),
    '',
    '## 失败清点',
    '',
    failures(records),
    '',
  ].join('\n');

  const outIndex = process.argv.indexOf('--out');
  if (outIndex >= 0 && process.argv[outIndex + 1] !== undefined) {
    fs.writeFileSync(process.argv[outIndex + 1], `${text}\n`);
    console.log(`已写入 ${process.argv[outIndex + 1]}`);
    return;
  }
  console.log(text);
}

main();
