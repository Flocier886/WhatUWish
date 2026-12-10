import {
  isLegacyDocFileMissingError,
  isLegacyDocFileTooLargeError,
  isLegacyDocForbiddenError,
} from './previewLimits';

export type LegacyDocFailureKind =
  | 'missing'
  | 'too-large'
  | 'forbidden'
  | 'network'
  | 'parse';

export interface LegacyDocFailure {
  kind: LegacyDocFailureKind;
  message: string;
  /** 是否值得重试；404/超限/无权限重试通常无意义。 */
  retryable: boolean;
}

/**
 * 把取数/解析/渲染错误翻译成任务卡 §5/§6 的固定文案。
 *
 * 错误必须分类，而不是统一成「Word 文件无法预览」：文件缺失、超过预览上限、
 * 无权限、网络不可用、解析失败对用户意味着完全不同的下一步动作。
 */
export function classifyLegacyDocFailure(error: unknown): LegacyDocFailure {
  if (isLegacyDocFileMissingError(error) || isLegacyDocFileTooLargeError(error)) {
    return {
      kind: isLegacyDocFileMissingError(error) ? 'missing' : 'too-large',
      message: '文件不存在或超过预览上限',
      retryable: false,
    };
  }
  if (isLegacyDocForbiddenError(error)) {
    return {
      kind: 'forbidden',
      message: '你当前没有权限访问这个文件',
      retryable: false,
    };
  }

  const text = error instanceof Error ? error.message : String(error ?? '');
  if (/Failed to fetch|NetworkError|Network response was not ok|Load failed/iu.test(text)) {
    return {
      kind: 'network',
      message: '预览服务暂时不可用，请稍后重试',
      retryable: true,
    };
  }

  return {
    kind: 'parse',
    message: 'Word 文件无法预览',
    retryable: true,
  };
}
