import { describe, expect, it } from 'vitest';
import { artifactRunSourceLabel, WORKBENCH_SOURCE_NAME } from './artifactDisplay';

describe('artifactRunSourceLabel', () => {
  it('优先显示 Run 任务文本', () => {
    expect(artifactRunSourceLabel({ runTask: '整理课程反馈并导出总结', sourceName: 'workspace_register' }))
      .toBe('整理课程反馈并导出总结');
  });

  it('sourceName 是工具名时不得当作 Run 任务，回退本会话产物', () => {
    expect(artifactRunSourceLabel({ sourceName: 'workspace_register' })).toBe('本会话产物');
    expect(artifactRunSourceLabel({ sourceName: 'artifact_save' })).toBe('本会话产物');
  });

  it('缺失 provenance 时显示本会话产物', () => {
    expect(artifactRunSourceLabel(undefined)).toBe('本会话产物');
    expect(artifactRunSourceLabel({})).toBe('本会话产物');
    expect(artifactRunSourceLabel({ sourceName: '   ' })).toBe('本会话产物');
  });

  it('工作台来源保留专用文案', () => {
    expect(artifactRunSourceLabel({ sourceName: WORKBENCH_SOURCE_NAME })).toBe('图片生成工作台');
  });

  it('可读的旧 sourceName 原样显示', () => {
    expect(artifactRunSourceLabel({ sourceName: '课程总结' })).toBe('课程总结');
  });
});
