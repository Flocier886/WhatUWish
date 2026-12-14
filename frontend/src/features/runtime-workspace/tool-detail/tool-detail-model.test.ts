import { beforeEach, describe, expect, it } from 'vitest';
import type { RuntimeOperation } from '@/domain/runtime/runtime-operation';
import {
  HIDDEN_RESULT_PLACEHOLDER, WORKSPACE_FILE_FALLBACK, buildToolDetailModel, clearToolDetailCacheForTests,
  displayFileName, humanPathText, sanitizeToolResultDisplay, toolDetailFamily,
} from './tool-detail-model';

function op(patch: Partial<RuntimeOperation> = {}): RuntimeOperation {
  return {
    operationId: 'tool-a', toolName: 'workspace_read', state: 'SUCCEEDED', lifecycleStartMissing: false,
    updatedAt: '2026-12-08T00:00:01Z', argumentsSummary: '读取 outputs/report.md', resultSummary: '读取 42 行',
    stages: [], artifactIds: [], isRich: false, ...patch,
  };
}

beforeEach(() => clearToolDetailCacheForTests());

describe('tool-detail-model', () => {
  it('read：解析路径/范围/行数/正文', () => {
    const model = buildToolDetailModel(op({
      toolResult: JSON.stringify({ path: 'outputs/report.md', startLine: 1, endLine: 42, content: '# 报告\n正文' }),
    }));
    expect(model.family).toBe('read');
    expect(model.read).toMatchObject({ path: 'outputs/report.md', startLine: 1, endLine: 42, lineCount: 42, content: '# 报告\n正文' });
  });

  it('edit：按文件解析 diff；search：解析命中与空结果', () => {
    const edit = buildToolDetailModel(op({
      toolName: 'workspace_edit',
      toolResult: JSON.stringify({ files: [{ path: 'a.md', diff: '@@ -1 +1 @@\n-old\n+new' }, { path: 'b.md', patch: '+added' }] }),
    }));
    expect(edit.family).toBe('edit');
    expect(edit.edit?.files.map((file) => file.path)).toEqual(['a.md', 'b.md']);
    expect(edit.edit?.files[0].diff).toContain('-old');

    const search = buildToolDetailModel(op({
      toolName: 'workspace_grep',
      toolResult: JSON.stringify({ matches: [{ path: 'a.md', line: 3, text: 'deadline' }] }),
    }));
    expect(search.family).toBe('search');
    expect(search.search?.count).toBeUndefined();
    expect(search.search?.hits[0]).toMatchObject({ path: 'a.md', line: 3, snippet: 'deadline' });

    const empty = buildToolDetailModel(op({ toolName: 'workspace_grep', toolResult: '{"matches":[]}' }));
    expect(empty.search?.hits).toEqual([]);
    expect(empty.search?.count).toBeUndefined();
    expect(empty.hasVisibleStructured).toBe(false);
  });

  it('code：解析命令/stdout/stderr/退出码/生成文件', () => {
    const model = buildToolDetailModel(op({
      toolName: 'code_execution',
      toolResult: JSON.stringify({ command: 'python check.py', stdout: 'ok', stderr: 'warn', exitCode: 1, generatedFiles: ['outputs/a.csv'] }),
    }));
    expect(model.family).toBe('code');
    expect(model.code).toEqual({ command: 'python check.py', stdout: 'ok', stderr: 'warn', exitCode: '1', generatedFiles: ['outputs/a.csv'] });
  });

  it('read：真实 unchanged/message/nextLine/truncated', () => {
    const unchanged = buildToolDetailModel(op({
      toolResult: JSON.stringify({ path: 'outputs/report.md', startLine: 1, lineCount: 120, unchanged: true,
        message: '文件与上次同范围读取时相同，请使用本轮先前的 workspace_read 结果' }),
    }));
    expect(unchanged.read).toMatchObject({ path: 'outputs/report.md', lineCount: 120, unchanged: true });
    expect(unchanged.read?.message).toContain('上次同范围');
    expect(unchanged.hasVisibleStructured).toBe(true);

    const truncated = buildToolDetailModel(op({
      toolResult: JSON.stringify({ path: 'a.md', startLine: 1, content: '1 | a', nextLine: 2, truncated: true }),
    }));
    expect(truncated.read).toMatchObject({ nextLine: 2, truncated: true });
  });

  it('browser：只对 stdout 做一次受限 JSON 解析，失败保留原样', () => {
    const parsed = buildToolDetailModel(op({
      toolName: 'browser',
      toolResult: JSON.stringify({ ok: true, tool: 'browser', exit_code: 0, stdout: JSON.stringify({ url: 'https://example.com', title: 'Example Domain' }),
        stderr: '', truncated: false, notice: 'Agent 浏览器已重建' }),
    }));
    expect(parsed.browser).toMatchObject({ ok: true, exitCode: '0', url: 'https://example.com', title: 'Example Domain',
      stdoutParsed: true, notice: 'Agent 浏览器已重建' });

    const plain = buildToolDetailModel(op({
      toolName: 'browser',
      toolResult: JSON.stringify({ ok: true, exit_code: 0, stdout: 'URL: https://example.com/\\ntitle: Example Domain\\n', stderr: '' }),
    }));
    expect(plain.browser?.stdoutParsed).toBe(false);
    expect(plain.browser?.stdout).toContain('URL: https://example.com/');
    expect(plain.browser?.exitCode).toBe('0');
  });

  it('parseKind × 工具族：text/shell/invalid-json/未知 JSON 都不可展示结构化', () => {
    const readText = buildToolDetailModel(op({ toolResult: '纯文本结果' }));
    expect(readText.parseKind).toBe('text');
    expect(readText.hasVisibleStructured).toBe(false);

    const readShell = buildToolDetailModel(op({ toolResult: '{"text":"完整结果"}' }));
    expect(readShell.parseKind).toBe('shell');
    expect(readShell.jsonShell).toBe(true);
    expect(readShell.hasVisibleStructured).toBe(false);

    const codeBadJson = buildToolDetailModel(op({ toolName: 'code_execution', toolResult: '{"stdout": "unterminated"' }));
    expect(codeBadJson.parseKind).toBe('invalid-json');
    expect(codeBadJson.hasVisibleStructured).toBe(false);

    const unknownCode = buildToolDetailModel(op({ toolName: 'code_execution', toolResult: '{"foo":"bar"}' }));
    expect(unknownCode.parseKind).toBe('json');
    expect(unknownCode.hasVisibleStructured).toBe(false);

    const unknownRead = buildToolDetailModel(op({ toolResult: '{"foo":"bar"}' }));
    expect(unknownRead.hasVisibleStructured).toBe(false);
  });

  it('deep_search_tool 真实 structured：summary/sourceCount/artifacts，不产生 0 命中', () => {
    const model = buildToolDetailModel(op({
      toolName: 'deep_search_tool',
      toolResult: JSON.stringify({
        summary: '已完成竞品定价调研', sourceCount: 12, evidenceCount: 8,
        artifacts: [{ name: '竞品报告.md' }, { name: '来源清单.csv' }],
      }),
    }));
    expect(model.title).toBe('深度研究');
    expect(model.search?.deepSearch).toMatchObject({
      summary: '已完成竞品定价调研', sourceCount: 12, evidenceCount: 8,
      artifacts: ['竞品报告.md', '来源清单.csv'],
    });
    expect(model.search?.count).toBeUndefined();
    expect(model.hasVisibleStructured).toBe(true);
  });

  it('W2 真实 browser/read 样例（T-25 05-browser-offline.json）可解析', () => {
    const browserSample = JSON.stringify({
      duration_ms: 6428,
      stdout: '{\n  "url": "https://example.com",\n  "page": "[产物]"\n}\n',
      exit_code: 0,
      truncated: false,
      timed_out: false,
      ok: true,
      stderr: 'Plugin warning',
    });
    const browser = buildToolDetailModel(op({ toolName: 'agent_browser', toolResult: browserSample }));
    expect(browser.browser).toMatchObject({ ok: true, exitCode: '0', url: 'https://example.com', stdoutParsed: true, durationMs: 6428 });

    const readSample = JSON.stringify({
      path: '.whatuwish/observations/skill_view-1796709360797-1.txt',
      nextLine: 151,
      startLine: 1,
      truncated: true,
      content: '1 | # opencli-browser\n2 | \n3 | The first reader of this CLI is an agent, not a human.',
    });
    const read = buildToolDetailModel(op({ toolName: 'workspace_read', toolResult: readSample }));
    expect(read.read).toMatchObject({ startLine: 1, nextLine: 151, truncated: true });
    expect(read.read?.content).toContain('opencli-browser');
  });

  it('结构化对象无任何可展示字段时标记回退原文', () => {
    const emptyEdit = buildToolDetailModel(op({ toolName: 'workspace_edit', toolResult: '{}' }));
    expect(emptyEdit.hasVisibleStructured).toBe(false);
    const emptyCode = buildToolDetailModel(op({ toolName: 'code_execution', toolResult: '{}' }));
    expect(emptyCode.hasVisibleStructured).toBe(false);
    const unknownKeys = buildToolDetailModel(op({ toolName: 'workspace_read', toolResult: '{"foo":"bar"}' }));
    expect(unknownKeys.hasVisibleStructured).toBe(false);
  });

  it('{text} JSON 壳原样保留，不自行解包', () => {
    const raw = '{"text":"完整结果"}';
    const model = buildToolDetailModel(op({ toolResult: raw }));
    expect(model.parseKind).toBe('shell');
    expect(model.jsonShell).toBe(true);
    expect(model.rawResult).toBe(raw);
  });

  it('旧 replay 无 toolResult → parseKind none，不回退 observation', () => {
    const model = buildToolDetailModel(op({ toolResult: null, observation: '不应出现' }));
    expect(model.parseKind).toBe('none');
    expect(model.rawResult).toBeUndefined();
  });

  it('同一 operationId 不同原文不串缓存', () => {
    const first = buildToolDetailModel(op({ toolResult: '{"path":"a.md","content":"A"}' }));
    const second = buildToolDetailModel(op({ toolResult: '{"path":"a.md","content":"B"}' }));
    expect(first.read?.content).toBe('A');
    expect(second.read?.content).toBe('B');
  });

  it('displayFileName：只保留 basename，隐去目录/绝对路径/UUID；空值回退工作区文件', () => {
    expect(displayFileName('outputs/report.md')).toBe('report.md');
    expect(displayFileName('inputs/notes/a.md')).toBe('a.md');
    expect(displayFileName('.whatuwish/observations/skill_view-1796709360797-1.txt')).toBe('skill_view-1796709360797-1.txt');
    expect(displayFileName('C:\\Users\\agent\\report.md')).toBe('report.md');
    expect(displayFileName('/home/agent/report.md')).toBe('report.md');
    // 已有 basename 保持不变。
    expect(displayFileName('report.md')).toBe('report.md');
    // 空值、仅目录、盘符根、UUID 都回退。
    expect(displayFileName(undefined)).toBe(WORKSPACE_FILE_FALLBACK);
    expect(displayFileName('')).toBe(WORKSPACE_FILE_FALLBACK);
    expect(displayFileName('   ')).toBe(WORKSPACE_FILE_FALLBACK);
    expect(displayFileName('outputs/')).toBe(WORKSPACE_FILE_FALLBACK);
    expect(displayFileName('outputs')).toBe(WORKSPACE_FILE_FALLBACK);
    expect(displayFileName('inputs')).toBe(WORKSPACE_FILE_FALLBACK);
    expect(displayFileName('.whatuwish')).toBe(WORKSPACE_FILE_FALLBACK);
    expect(displayFileName('observations')).toBe(WORKSPACE_FILE_FALLBACK);
    expect(displayFileName('inputs\\')).toBe(WORKSPACE_FILE_FALLBACK);
    expect(displayFileName('C:\\')).toBe(WORKSPACE_FILE_FALLBACK);
    expect(displayFileName('/home/agent/')).toBe(WORKSPACE_FILE_FALLBACK);
    expect(displayFileName('00000000-0000-4000-8000-000000000000')).toBe(WORKSPACE_FILE_FALLBACK);
  });

  it('goal/resultSummary 只留路径 basename', () => {
    const model = buildToolDetailModel(op({
      toolName: 'workspace_read',
      argumentsSummary: '读取 outputs/report.md',
      resultSummary: '已读取 /home/agent/notes.md',
    }));
    expect(model.goal).toBe('读取 report.md');
    expect(model.resultSummary).toBe('已读取 notes.md');
  });

  it('rawResult：嵌套 JSON 删除内部键、路径只留 basename，正文保留', () => {
    const raw = JSON.stringify({
      path: 'outputs/report.md',
      storageKey: 'secret/key',
      runId: 'run-1',
      nested: {
        items: [
          { relativePath: 'inputs/notes/a.md', toolInvocationId: 'tool-1', content: '内容 outputs/raw.txt 保留' },
          { fileName: 'C:\\Users\\agent\\b.md', observation: 'OBSERVATION_SECRET' },
        ],
      },
      stdout: 'saved to outputs/result.md',
    });
    const display = sanitizeToolResultDisplay(raw)!;
    for (const hidden of ['storageKey', 'runId', 'toolInvocationId', 'observation', 'outputs/', 'inputs/', 'C:\\Users']) {
      expect(display).not.toContain(hidden);
    }
    expect(display).toContain('"path":"report.md"');
    expect(display).toContain('a.md');
    expect(display).toContain('b.md');
    // 正文保留，只替换路径片段。
    expect(display).toContain('内容 raw.txt 保留');
    expect(display).toContain('saved to result.md');
  });

  it('rawResult：非 JSON 清洗路径与 UUID；清空后显示安全占位', () => {
    const display = sanitizeToolResultDisplay('写入 outputs/a.md；读取 /home/agent/x.txt；ID 00000000-0000-4000-8000-000000000000')!;
    expect(display).not.toContain('outputs/');
    expect(display).not.toContain('/home/agent');
    expect(display).not.toContain('00000000-0000-4000-8000-000000000000');
    expect(display).toContain('a.md');
    expect(display).toContain('x.txt');

    expect(sanitizeToolResultDisplay('00000000-0000-4000-8000-000000000000')).toBe(HIDDEN_RESULT_PLACEHOLDER);
    expect(sanitizeToolResultDisplay('{"storageKey":"x","runId":"y"}')).toBe(HIDDEN_RESULT_PLACEHOLDER);
    expect(sanitizeToolResultDisplay('{}')).toBe(HIDDEN_RESULT_PLACEHOLDER);
    expect(sanitizeToolResultDisplay('  ')).toBeUndefined();
  });

  it('humanPathText 不误改普通 URL 与非文件绝对路径', () => {
    expect(humanPathText('见 https://example.com/docs/a.md')).toBe('见 https://example.com/docs/a.md');
    expect(humanPathText('接口 /api/users 正常')).toBe('接口 /api/users 正常');
    expect(humanPathText('文件 /home/agent/report.md')).toBe('文件 report.md');
  });

  it('未知 presentation 标记降级；工具族稳定映射', () => {
    const model = buildToolDetailModel(op({
      toolResult: '{"ok":true}',
      presentation: { kind: 'custom.widget.v1', schemaVersion: '1', data: {} },
    }));
    expect(model.unknownPresentation).toBe(true);
    expect(toolDetailFamily('mcp__filesystem__read')).toBe('mcp');
    expect(toolDetailFamily('workspace_edit')).toBe('edit');
    expect(toolDetailFamily('artifact_save')).toBe('artifact');
    expect(toolDetailFamily('report_tool')).toBe('report');
    expect(toolDetailFamily('image_generation_tool')).toBe('image');
    expect(toolDetailFamily('agent_browser')).toBe('browser');
    expect(toolDetailFamily('custom.emit')).toBe('generic');
  });

  it('T-177 ask_user：数组型/截断参数仍解析出题目与选项，不把原始 JSON 当摘要', () => {
    const argsModel = buildToolDetailModel(op({
      toolName: 'ask_user',
      argumentsSummary: '[{"allowOther":true,"question":"统计范围取哪一种？","options":['
        + '{"id":"all","label":"全部"},{"id":"core","label":"仅核心"}],"multiSelect":false}]',
    }));
    expect(argsModel.family).toBe('ask-user');
    expect(argsModel.askUser?.questions[0]).toMatchObject({
      question: '统计范围取哪一种？', multiSelect: false, allowOther: true,
    });
    expect(argsModel.askUser?.questions[0].options.map((option) => option.label)).toEqual(['全部', '仅核心']);
    expect(argsModel.goal).toBe('统计范围取哪一种？ · 2 个选项');
    expect(argsModel.goal).not.toMatch(/allowOther|\[|\{/);

    const truncated = buildToolDetailModel(op({
      toolName: 'ask_user',
      argumentsSummary: 'questions=[{"allowOther":true,"question":"输出格式？","options":[{"description":…',
    }));
    expect(truncated.askUser?.questions[0].question).toBe('输出格式？');
    expect(truncated.goal).not.toMatch(/allowOther|questions=|\[\{/);
  });

  it('T-177 ask_user：结构化状态/多选/答案；ANSWERED 空 answers 不算未回答', () => {
    const answered = buildToolDetailModel(op({
      toolName: 'ask_user',
      toolResult: JSON.stringify({
        kind: 'QUESTION',
        questions: [
          { id: 'scope', header: '统计范围', question: '统计范围取哪一种？', multiSelect: false, allowOther: true,
            options: [{ id: 'all', label: '全部' }, { id: 'core', label: '仅核心' }] },
          { id: 'format', header: '输出格式', question: '交付格式？', multiSelect: true, allowOther: false,
            options: [{ id: 'pdf', label: 'PDF' }, { id: 'md', label: 'Markdown' }] },
        ],
        answers: [{ questionId: 'scope', optionIds: ['all'] }, { questionId: 'format', optionIds: ['pdf', 'md'] }],
        requestStatus: 'ANSWERED',
      }),
    }));
    expect(answered.family).toBe('ask-user');
    expect(answered.hasVisibleStructured).toBe(true);
    expect(answered.askUser?.requestStatus).toBe('ANSWERED');
    expect(answered.askUser?.questions[1]).toMatchObject({ header: '输出格式', multiSelect: true, allowOther: false });
    expect(answered.askUser?.answers).toEqual([
      { questionId: 'scope', optionIds: ['all'] },
      { questionId: 'format', optionIds: ['pdf', 'md'] },
    ]);

    const emptyAnswers = buildToolDetailModel(op({
      toolName: 'ask_user',
      toolResult: JSON.stringify({
        questions: [{ id: 'q1', question: '继续吗？', options: [{ id: 'yes', label: '继续' }], multiSelect: false, allowOther: false }],
        answers: [], requestStatus: 'ANSWERED',
      }),
    }));
    expect(emptyAnswers.askUser?.requestStatus).toBe('ANSWERED');
    expect(emptyAnswers.askUser?.answers).toEqual([]);
  });
});
