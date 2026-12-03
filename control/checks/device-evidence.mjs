import { readFileSync } from 'node:fs';
import { touchesInterface } from '../../tools/check-pr-report.mjs';

const { files, deleted = [] } = JSON.parse(readFileSync(0, 'utf8'));
const checked = [...new Set([...files, ...deleted])].sort();
const evidenceFiles = touchesInterface(checked)
  ? checked.filter((file) => /^openspec\/changes\/[^/]+\/(?:tasks\.md$|assets\/)/u.test(file))
  : [];

const inject = evidenceFiles.length
  ? ['behavior', 'device-acceptance'].map((rubric) => ({
      step: `review/${rubric}`,
      obligations: [
        {
          id: `${rubric}-device-evidence-files`,
          type: 'rubric-item',
          target: { rubric, item: 'A1', files: evidenceFiles },
          required: false,
        },
      ],
    }))
  : [];

process.stdout.write(
  JSON.stringify({
    status: 'pass',
    summary: `真机验收新增 ${evidenceFiles.length} 份变动证据`,
    findings: [],
    checked,
    evidence: [],
    plan: { inject },
  }),
);
