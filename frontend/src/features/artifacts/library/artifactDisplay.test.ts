import { describe, expect, it } from 'vitest';
import {
  artifactProvenanceSourceLabel, artifactProvenanceSourceTypeLabel, artifactRunSourceLabel, WORKBENCH_SOURCE_NAME,
} from './artifactDisplay';

describe('artifactRunSourceLabel', () => {
  it('V-02：绝不把 runTask 原文（含换行/长 prompt）当来源', () => {
    expect(artifactRunSourceLabel({
      runTask: '整理课程反馈\n并导出总结，登记文件 workspace_register', sourceName: 'workspace_register',
    })).toBe('工作区文件');
    expect(artifactRunSourceLabel({ runTask: '原始 prompt\n第二行' })).toBe('本次运行');
    expect(artifactRunSourceLabel({ runTask: '登记文件'.repeat(20), sourceName: 'report_tool' })).toBe('生成报告');
  });

  it('sourceName 走人话映射：工作区文件 / 深度研究 / 生成报告等', () => {
    expect(artifactRunSourceLabel({ sourceName: 'workspace_write' })).toBe('工作区文件');
    expect(artifactRunSourceLabel({ sourceName: 'deep_search_tool' })).toBe('深度研究');
    expect(artifactRunSourceLabel({ sourceName: 'report_tool' })).toBe('生成报告');
    expect(artifactRunSourceLabel({ sourceName: 'image_generation_tool' })).toBe('生成图片');
  });

  it('未知机器标识/缺失 provenance 回退“本次运行”，不出现字面换行或“登记文件”', () => {
    for (const provenance of [undefined, {}, { sourceName: '   ' }, { sourceName: 'artifact_save' }]) {
      const label = artifactRunSourceLabel(provenance);
      expect(label).toBe('本次运行');
      expect(label).not.toContain('\n');
      expect(label).not.toContain('登记文件');
    }
  });

  it('工作台来源保留专用文案', () => {
    expect(artifactRunSourceLabel({ sourceName: WORKBENCH_SOURCE_NAME })).toBe('图片生成工作台');
  });

  it('可读的旧 sourceName 原样显示', () => {
    expect(artifactRunSourceLabel({ sourceName: '课程总结' })).toBe('课程总结');
  });
});

describe('artifactProvenanceSourceLabel', () => {
  it.each([
    ['deep_search_tool', '深度研究'],
    ['report_tool', '生成报告'],
    ['image_generation_tool', '生成图片'],
    ['workspace_register', '工作区文件'],
    ['workspace_write', '工作区文件'],
    ['code_execution', '代码执行'],
    ['python_tool', '工具产物'],
    ['python_artifact', '工具产物'],
    ['bash', '命令执行'],
  ])('%s → %s', (sourceName, expected) => {
    expect(artifactProvenanceSourceLabel(sourceName)).toBe(expected);
  });

  it('未知机器标识回退“本会话产物”，不原样输出', () => {
    expect(artifactProvenanceSourceLabel('mystery_tool')).toBe('本会话产物');
    expect(artifactProvenanceSourceLabel('unknown')).toBe('本会话产物');
    expect(artifactProvenanceSourceLabel('mystery_tool')).not.toBe('mystery_tool');
  });

  it('空值与可读文本', () => {
    expect(artifactProvenanceSourceLabel(undefined)).toBeUndefined();
    expect(artifactProvenanceSourceLabel('   ')).toBeUndefined();
    expect(artifactProvenanceSourceLabel(WORKBENCH_SOURCE_NAME)).toBe('图片生成工作台');
    expect(artifactProvenanceSourceLabel('课程总结')).toBe('课程总结');
  });
});

describe('artifactProvenanceSourceTypeLabel', () => {
  it.each([
    ['tool_output', '工具产出'],
    ['python_artifact', '工具产物'],
    ['code_execution', '代码执行'],
    ['workspace_write', '工作区'],
    ['workspace_register', '工作区'],
    ['deep_search', '深度研究'],
    ['image_generation', '图片生成'],
  ])('%s → %s', (sourceType, expected) => {
    expect(artifactProvenanceSourceTypeLabel(sourceType)).toBe(expected);
  });

  it('未知机器标识返回 undefined（整行省略），不原样输出', () => {
    expect(artifactProvenanceSourceTypeLabel('mystery_type')).toBeUndefined();
    expect(artifactProvenanceSourceTypeLabel(undefined)).toBeUndefined();
    expect(artifactProvenanceSourceTypeLabel('  ')).toBeUndefined();
  });
});
