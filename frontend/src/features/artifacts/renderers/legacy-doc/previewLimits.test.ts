import { describe, expect, it } from 'vitest';
import {
  LegacyDocFileMissingError,
  LegacyDocFileTooLargeError,
  LegacyDocForbiddenError,
  MAX_LEGACY_DOC_PREVIEW_BYTES,
  MAX_LEGACY_DOC_PREVIEW_MB,
  assertLegacyDocPreviewSize,
  isLegacyDocFileMissingError,
  isLegacyDocFileTooLargeError,
} from './previewLimits';
import { classifyLegacyDocFailure } from './legacyDocErrors';

describe('legacy-doc previewLimits', () => {
  it('任务卡上限为 50MB，超过才拒绝', () => {
    expect(MAX_LEGACY_DOC_PREVIEW_MB).toBe(50);
    expect(() => assertLegacyDocPreviewSize(MAX_LEGACY_DOC_PREVIEW_BYTES)).not.toThrow();
    expect(() => assertLegacyDocPreviewSize(MAX_LEGACY_DOC_PREVIEW_BYTES + 1))
      .toThrow(LegacyDocFileTooLargeError);
  });

  it('未知体积放行', () => {
    expect(() => assertLegacyDocPreviewSize(null)).not.toThrow();
    expect(() => assertLegacyDocPreviewSize(Number.NaN)).not.toThrow();
    expect(() => assertLegacyDocPreviewSize(0)).not.toThrow();
  });

  it('错误分类保持类型可判定', () => {
    expect(isLegacyDocFileMissingError(new LegacyDocFileMissingError())).toBe(true);
    expect(isLegacyDocFileTooLargeError(new LegacyDocFileTooLargeError(1))).toBe(true);
    expect(isLegacyDocFileMissingError(new Error('x'))).toBe(false);
  });
});

describe('classifyLegacyDocFailure', () => {
  it('缺文件/超限使用卡片文案且不提供重试', () => {
    expect(classifyLegacyDocFailure(new LegacyDocFileMissingError())).toEqual({
      kind: 'missing',
      message: '文件不存在或超过预览上限',
      retryable: false,
    });
    expect(classifyLegacyDocFailure(new LegacyDocFileTooLargeError(1))).toEqual({
      kind: 'too-large',
      message: '文件不存在或超过预览上限',
      retryable: false,
    });
  });

  it('403 无权限单独归类', () => {
    expect(classifyLegacyDocFailure(new LegacyDocForbiddenError())).toEqual({
      kind: 'forbidden',
      message: '你当前没有权限访问这个文件',
      retryable: false,
    });
  });

  it('网络错误可重试', () => {
    expect(classifyLegacyDocFailure(new TypeError('Failed to fetch'))).toEqual({
      kind: 'network',
      message: '预览服务暂时不可用，请稍后重试',
      retryable: true,
    });
  });

  it('解析失败回落到 Word 错误文案并可重试', () => {
    expect(classifyLegacyDocFailure(new Error('wasm init failed'))).toEqual({
      kind: 'parse',
      message: 'Word 文件无法预览',
      retryable: true,
    });
    // 解析器内部也可能抛 TypeError；不能把所有 TypeError 都误判成网络错误。
    expect(classifyLegacyDocFailure(new TypeError('cannot read properties of undefined'))).toEqual({
      kind: 'parse',
      message: 'Word 文件无法预览',
      retryable: true,
    });
  });
});
