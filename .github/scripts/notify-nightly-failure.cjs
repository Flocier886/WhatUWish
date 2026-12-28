'use strict';

/**
 * 第二层 nightly 失败通知：为失败 job 创建 GitHub Issue；同一 job 已有 open issue 时
 * 追加评论而不是重复建单。由 actions/github-script@v9 调用（使用注入的 github/context/core 与本地 require）。
 *
 * 需要的 env：
 *   JOB_KEY / JOB_NAME / FAILURE_CASES_FILE / RUN_URL
 */

const fs = require('node:fs');

function readFailureCases(filePath) {
  if (!filePath) {
    return '（未提供失败用例文件）';
  }
  try {
    const text = fs.readFileSync(filePath, 'utf8').trim();
    return text || '（失败用例清单为空）';
  } catch (error) {
    return `（未读取到失败用例文件：${error.code || error.message}）`;
  }
}

module.exports = async function notifyNightlyFailure({ github, context, core }) {
  const owner = context.repo.owner;
  const repo = context.repo.repo;
  const jobKey = process.env.JOB_KEY;
  const jobName = process.env.JOB_NAME || jobKey;
  const runUrl = process.env.RUN_URL
    || `${context.serverUrl}/${owner}/${repo}/actions/runs/${context.runId}`;
  const runDate = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const marker = `<!-- whatuwish-nightly-job:${jobKey} -->`;
  const failureCases = readFailureCases(process.env.FAILURE_CASES_FILE);

  const title = `[Nightly] ${runDate} ${jobName} 失败`;
  const body = [
    marker,
    '第二层 nightly 巡检失败（不阻塞合并，但需要跟进修复）。',
    '',
    `- 失败 job：\`${jobName}\`（key: \`${jobKey}\`）`,
    `- 日期（Asia/Shanghai）：${runDate}`,
    `- 提交：\`${context.sha}\``,
    `- Run：[${runUrl}](${runUrl})`,
    '',
    '### 失败用例',
    '',
    '```text',
    failureCases,
    '```',
    '',
    '> 修复时不要通过删除测试、跳过用例或降低断言来变绿；修复后关闭本 issue。',
  ].join('\n');

  const openIssues = await github.paginate(github.rest.issues.listForRepo, {
    owner,
    repo,
    state: 'open',
    per_page: 100,
  });
  const existing = openIssues.find(
    (issue) => !issue.pull_request && typeof issue.body === 'string' && issue.body.includes(marker),
  );

  if (existing) {
    const comment = [
      `再次失败（${runDate}，提交 \`${context.sha}\`）：[${runUrl}](${runUrl})`,
      '',
      '```text',
      failureCases,
      '```',
    ].join('\n');
    const response = await github.rest.issues.createComment({
      owner,
      repo,
      issue_number: existing.number,
      body: comment,
    });
    core.info(`已更新已有 issue #${existing.number}: ${response.data.html_url}`);
    return;
  }

  const response = await github.rest.issues.create({
    owner,
    repo,
    title,
    body,
  });
  core.info(`已创建 issue #${response.data.number}: ${response.data.html_url}`);
};
