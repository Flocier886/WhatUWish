import { describe, expect, it } from 'vitest';
import { looksLikeDiffFileName, parseUnifiedDiff } from './diffModel';

const MULTI_FILE = [
  '--- a/src/main.ts',
  '+++ b/src/main.ts',
  '@@ -1,3 +1,3 @@',
  ' const a = 1;',
  '-const b = 2;',
  '+const b = 3;',
  ' const c = 4;',
  '--- a/docs/readme.md',
  '+++ b/docs/readme.md',
  '@@ -1 +1,2 @@',
  ' # Readme',
  '+new line',
].join('\n');

describe('parseUnifiedDiff', () => {
  it('解析多文件、hunk 与新旧行号，统计增删', () => {
    const result = parseUnifiedDiff(MULTI_FILE);
    expect(result.valid).toBe(true);
    expect(result.truncated).toBe(false);
    expect(result.files.map((file) => file.path)).toEqual(['src/main.ts', 'docs/readme.md']);
    expect(result.files[0].hunks[0].lines).toMatchObject([
      { kind: 'context', oldLine: 1, newLine: 1 },
      { kind: 'del', oldLine: 2 },
      { kind: 'add', newLine: 2 },
      { kind: 'context', oldLine: 3, newLine: 3 },
    ]);
    expect(result).toMatchObject({ added: 2, removed: 1, totalBodyLines: 6 });
  });

  it('识别 T-144 截断说明与未闭合 hunk，不冒充完整 diff', () => {
    const result = parseUnifiedDiff([
      '--- a/a.txt', '+++ b/a.txt', '@@ -1,2 +1,2 @@', ' keep', ' ... (2 more hunks omitted)',
    ].join('\n'));
    expect(result.valid).toBe(true);
    expect(result.truncated).toBe(true);
    expect(result.files[0].hunks[0].lines.at(-1)).toMatchObject({ kind: 'meta' });
  });

  it('hunk 预算未耗尽时 ---/+++ 是增删正文，不是文件头', () => {
    const result = parseUnifiedDiff([
      '--- a/schema.sql', '+++ b/schema.sql', '@@ -1,1 +1,1 @@',
      '--- note', '+++ counter',
    ].join('\n'));
    expect(result.valid).toBe(true);
    expect(result.truncated).toBe(false);
    expect(result.files).toHaveLength(1);
    expect(result.files[0].path).toBe('schema.sql');
    expect(result.files[0].hunks[0].lines).toMatchObject([
      { kind: 'del', text: '-- note', oldLine: 1 },
      { kind: 'add', text: '++ counter', newLine: 1 },
    ]);
  });

  it('未闭合 hunk 后紧跟 diff --git：标截断且两个文件都解析', () => {
    const result = parseUnifiedDiff([
      '--- a/a.txt', '+++ b/a.txt', '@@ -1,3 +1,3 @@', ' keep',
      'diff --git a/b.txt b/b.txt',
      '--- a/b.txt', '+++ b/b.txt', '@@ -1 +1 @@', '-old', '+new',
    ].join('\n'));
    expect(result.truncated).toBe(true);
    expect(result.files.map((file) => file.path)).toEqual(['a.txt', 'b.txt']);
    expect(result.files[1].hunks[0].lines).toMatchObject([
      { kind: 'del', text: 'old' },
      { kind: 'add', text: 'new' },
    ]);
  });

  it('普通文本不伪装成 diff', () => {
    expect(parseUnifiedDiff('这不是 diff，只有一段说明。')).toMatchObject({ valid: false, files: [] });
  });

  it('只按受控扩展名判断 diff 文件名', () => {
    expect(looksLikeDiffFileName('outputs/change.diff')).toBe(true);
    expect(looksLikeDiffFileName('fix.PATCH')).toBe(true);
    expect(looksLikeDiffFileName('main.ts')).toBe(false);
  });
});
