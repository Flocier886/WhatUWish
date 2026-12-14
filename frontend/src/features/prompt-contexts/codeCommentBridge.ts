import { createContext, useContext } from 'react';
import type {
  CodeCommentAttachment,
  CodeCommentDraftInput,
  CodeCommentMutationResult,
} from './codeCommentContext';

/**
 * T-20261214-185：ChatPage 持有按会话隔离的代码评论/注释状态；
 * 代码查看器经此上下文读写，避免改动 runtime-workspace 的组件树。
 */
export interface CodeCommentWorkspaceValue {
  /** 当前会话全部代码评论（含是否在输入框 chips 中）。 */
  comments: readonly CodeCommentAttachment[];
  addComment(input: CodeCommentDraftInput): CodeCommentMutationResult;
  updateComment(id: string, comment: string): CodeCommentMutationResult;
  removeComment(id: string): void;
  setInComposer(id: string, inComposer: boolean): CodeCommentMutationResult;
}

export const CodeCommentWorkspaceContext = createContext<CodeCommentWorkspaceValue | null>(null);

export function useCodeCommentWorkspace(): CodeCommentWorkspaceValue | null {
  return useContext(CodeCommentWorkspaceContext);
}
