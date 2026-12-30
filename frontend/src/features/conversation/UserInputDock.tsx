import { ChevronDown, RefreshCw, Square } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Badge, Button, IconButton, InlineNotice, Skeleton, Textarea, type BadgeTone } from '@/components/ui';
import { activeRunPath, runInProgressDetails } from '@/gateways/app-error';
import type { UserInputAnswerItem, UserInputQuestion } from '@/gateways/RuntimeDataSource';
import {
  clearUserInputDraft, describeExpiry, presentAnswerError, readUserInputDraft, requestComposerFocus,
  USER_INPUT_DOCK_FOCUS_EVENT, writeUserInputDraft, type UserInputSnapshot,
} from './user-input';
import styles from './UserInputDock.module.css';

interface UserInputDockProps {
  snapshot: UserInputSnapshot;
  cancelling: boolean;
  /** 旧单题用前两个参数；多题用 answers（questionId/optionIds/text）整体提交。 */
  onAnswer(optionId: string | undefined, text: string | undefined, answers?: UserInputAnswerItem[]): Promise<boolean>;
  onStop(): void;
  onRetryLoad(): void;
  onRefreshStatus(): void;
  /** 409 RUN_IN_PROGRESS 时打开已有任务；缺省用整页跳转兜底。 */
  onOpenRunningRun?(path: string): void;
}

const VALIDATION_MESSAGE = '还没有回答。先选择一个选项，或写一段回答，再提交。';
const LEGACY_QUESTION_ID = 'q1';
const FIELD_SELECTOR = 'input[type="radio"]:not(:disabled), input[type="checkbox"]:not(:disabled), textarea:not(:disabled), button[data-hitl-primary]:not(:disabled)';

interface QuestionAnswer {
  optionIds: string[];
  text: string;
}

/** 逐题校验：漏答、多选为空、单选多选、越界选项、other 文本不被允许。 */
function validateQuestion(question: UserInputQuestion, answer: QuestionAnswer | undefined): string | undefined {
  const optionIds = answer?.optionIds ?? [];
  const text = answer?.text.trim();
  if (optionIds.length === 0 && !text) {
    return question.options.length > 0 ? '请选择选项，或填写“其他回答”。' : '请填写回答。';
  }
  if (!question.multiSelect && optionIds.length > 1) return '单选题只能选择一个选项。';
  if (question.options.length > 0 && optionIds.some((id) => !question.options.some((option) => option.id === id))) {
    return '选项已变化，请重新选择。';
  }
  if (text && !question.allowOther) return '该问题不支持自由文本。';
  return undefined;
}

function pickQuestion(questions: UserInputQuestion[], index: number): UserInputQuestion {
  return questions[Math.min(Math.max(index, 0), questions.length - 1)] ?? questions[0];
}

/** 文本录入控件与输入法组合期间不劫持按键；radio/checkbox 仍允许数字/Enter 快捷键。 */
function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  if (element.isContentEditable) return true;
  const tag = element.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag !== 'INPUT') return false;
  const type = (element as HTMLInputElement).type;
  return !['radio', 'checkbox', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(type);
}

/** 按钮/链接的 Enter 由浏览器原生激活，Dock 不再重复触发主操作。 */
function isNativeActivationTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  return element.tagName === 'BUTTON' || element.tagName === 'A' || element.tagName === 'SUMMARY';
}

/** 方案 B：等待期间替代普通输入框；桌面常驻，窄屏为底部 sheet。多题按 A 逐题步进。 */
export function UserInputDock({ snapshot, cancelling, onAnswer, onStop, onRetryLoad, onRefreshStatus, onOpenRunningRun }: UserInputDockProps) {
  const { requestId, options, allowFreeText } = snapshot;
  const [selectedOptionId, setSelectedOptionId] = useState<string>();
  const [text, setText] = useState('');
  const [validation, setValidation] = useState<string>();
  const [collapsed, setCollapsed] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  // 多题状态：当前步、最远已访步、逐题回答与逐题错误；旧单题继续用上面的 selectedOptionId/text。
  const [currentIndex, setCurrentIndex] = useState(0);
  // 未访问题号禁用；已访问题可回看/修改，步进不跳过未答当前题。
  const [maxVisited, setMaxVisited] = useState(0);
  const [answersByQuestion, setAnswersByQuestion] = useState<Record<string, QuestionAnswer>>({});
  const [questionErrors, setQuestionErrors] = useState<Record<string, string>>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const collapseRef = useRef<HTMLButtonElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  // 挂起的聚焦 rAF 与代际令牌：新的调度/导航/用户交互会让旧回调取消或失效，避免切题后抢焦点。
  const pendingFocusFrame = useRef<number | null>(null);
  const focusGeneration = useRef(0);
  // 同一 requestId 只自动聚焦一次；载入完成/展开后的重渲染不重复抢焦点。
  const autoFocusedRequest = useRef('');
  // 用户在 Dock 内主动操作后，本 requestId 不再抢占焦点（HITL 打断语义只对“新问题未交互”生效）。
  const userInteracted = useRef(false);
  // 自动聚焦状态可观察：IDLE → PENDING（字段未就绪，有界重试）→ FOCUSED / MISSED。
  // 不把“已尝试”伪称“已聚焦”：只有允许目标真正拿到焦点才记 FOCUSED。
  const [autoFocusState, setAutoFocusState] = useState<'IDLE' | 'PENDING' | 'FOCUSED' | 'MISSED'>('IDLE');
  const [keyboardAnnouncement, setKeyboardAnnouncement] = useState({ id: 0, text: '' });

  // 只有后端返回 questions 才进入多题步进；旧响应合成为单题但保持原布局。
  const multi = Boolean(snapshot.questions?.length);
  const questions = useMemo<UserInputQuestion[]>(() => {
    if (snapshot.questions?.length) return snapshot.questions;
    return [{
      id: LEGACY_QUESTION_ID,
      question: snapshot.question || 'Agent 正在等待你的回答',
      options: snapshot.options,
      multiSelect: false,
      allowOther: snapshot.allowFreeText,
    }];
  }, [snapshot.questions, snapshot.question, snapshot.options, snapshot.allowFreeText]);
  const currentQuestion = pickQuestion(questions, currentIndex);
  const currentAnswer = answersByQuestion[currentQuestion.id] ?? { optionIds: [], text: '' };
  const questionError = questionErrors[currentQuestion.id];
  const questionErrorId = `user-input-q-error-${requestId}-${currentQuestion.id}`;

  const expiresAtMs = snapshot.expiresAt ? Date.parse(snapshot.expiresAt) : Number.NaN;
  // 服务端惰性判定过期；本地计时器只负责把已到的截止时间立即变成不可提交。
  const expired = snapshot.status === 'EXPIRED'
    || (snapshot.status === 'PENDING' && Number.isFinite(expiresAtMs) && expiresAtMs <= now);
  // 已过期时不再显示倒计时，避免「已过期 + 还剩 N 分钟」自相矛盾。
  const expiryLabel = expired ? undefined : describeExpiry(snapshot.expiresAt, now);
  const error = snapshot.answerError ? presentAnswerError(snapshot.answerError) : undefined;
  const conflictDetails = runInProgressDetails(snapshot.answerError);
  const conflictPath = activeRunPath(conflictDetails);
  // IDLE 表示等待事件已到、查询尚未开始；先按载入态禁用，避免用未校验状态提交。
  const loading = snapshot.loadState === 'LOADING' || snapshot.loadState === 'IDLE';
  const loadFailed = snapshot.loadState === 'ERROR';
  const locked = Boolean(error?.locked);
  const disabled = expired || loading || loadFailed || locked || snapshot.submitting;
  const canSubmit = !disabled && (Boolean(selectedOptionId) || (allowFreeText && Boolean(text.trim())));

  // 每个新 requestId 重置交互/聚焦状态；同一请求内的载入重渲染不清除“用户已操作”。
  useEffect(() => {
    userInteracted.current = false;
    setAutoFocusState('IDLE');
  }, [requestId]);

  /** 取消挂起的聚焦 rAF 并递增代际令牌，让已排队的旧回调失效。 */
  const cancelScheduledFocus = useCallback(() => {
    focusGeneration.current += 1;
    if (pendingFocusFrame.current !== null) {
      window.cancelAnimationFrame(pendingFocusFrame.current);
      pendingFocusFrame.current = null;
    }
  }, []);

  useEffect(() => () => cancelScheduledFocus(), [cancelScheduledFocus]);

  /** 同一时刻只保留一个聚焦 rAF；新调度/导航/用户交互都会取消或失效旧回调。 */
  const scheduleFocus = useCallback((focus: () => void) => {
    cancelScheduledFocus();
    const generation = focusGeneration.current;
    pendingFocusFrame.current = window.requestAnimationFrame(() => {
      pendingFocusFrame.current = null;
      if (generation !== focusGeneration.current) return;
      focus();
    });
  }, [cancelScheduledFocus]);

  useEffect(() => {
    cancelScheduledFocus();
  }, [cancelScheduledFocus, requestId]);

  // 新问题：恢复本地草稿（含多题当前步与逐题回答）；过期数据不再回填。
  useEffect(() => {
    const draft = readUserInputDraft(requestId);
    if (multi) {
      const next: Record<string, QuestionAnswer> = {};
      questions.forEach((question) => {
        const saved = draft.answers?.find((item) => item.questionId === question.id);
        const optionIds = (saved?.optionIds ?? []).filter((id) => question.options.some((option) => option.id === id));
        next[question.id] = {
          optionIds: question.multiSelect ? optionIds : optionIds.slice(0, 1),
          text: saved?.text ?? '',
        };
      });
      const restoredIndex = Math.min(Math.max(draft.currentIndex ?? 0, 0), questions.length - 1);
      const restoredVisited = Math.min(Math.max(draft.maxVisited ?? restoredIndex, restoredIndex, 0), questions.length - 1);
      setAnswersByQuestion(next);
      setCurrentIndex(restoredIndex);
      setMaxVisited(restoredVisited);
      setQuestionErrors({});
      setSelectedOptionId(undefined);
      setText('');
    } else {
      setSelectedOptionId(options.some((option) => option.id === draft.optionId) ? draft.optionId : undefined);
      setText(draft.text ?? '');
      setAnswersByQuestion({});
      setMaxVisited(0);
      setQuestionErrors({});
    }
    setValidation(undefined);
    setCollapsed(false);
  }, [multi, options, questions, requestId]);

  useEffect(() => {
    if (!snapshot.expiresAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [snapshot.expiresAt]);

  // 提交失败后焦点回到错误处；错误解除后由用户继续操作，不抢焦点。
  useEffect(() => {
    if (snapshot.answerError) alertRef.current?.focus({ preventScroll: true });
  }, [snapshot.answerError]);

  /** 允许的自动聚焦目标：启用的选项/文本 → 主按钮。收起按钮永远不是兜底目标。 */
  const findFocusTarget = useCallback((index: number): HTMLElement | null => {
    const root = rootRef.current;
    if (!root) return null;
    let scope: HTMLElement = root;
    if (multi) {
      const panel = root.querySelector<HTMLElement>(`[data-question-panel="${index}"]`);
      // 多题只在目标题面板仍存在（即仍是当前题）时聚焦；旧题面板已卸载时不回退到 root 抢其他题字段。
      if (!panel) return null;
      scope = panel;
    }
    // 当前题面板内：选项/文本（foot 的主按钮不在面板内，需回退到 root 查找）。
    return scope.querySelector<HTMLElement>(FIELD_SELECTOR)
      ?? root.querySelector<HTMLElement>('[data-hitl-primary]:not(:disabled)');
  }, [multi]);

  /** 聚焦并确认落点；没有允许目标时返回 false，由调用方决定重试/放弃，不得伪称成功。 */
  const focusQuestion = useCallback((index: number): boolean => {
    const target = findFocusTarget(index);
    if (!target) return false;
    target.focus({ preventScroll: true });
    return document.activeElement === target;
  }, [findFocusTarget]);

  const focusFirstField = useCallback(() => focusQuestion(multi ? currentIndex : 0),
    [currentIndex, focusQuestion, multi]);

  /** 数字键选中后把焦点移到对应选项，随后 Enter 可直接前进/提交。 */
  const focusOption = useCallback((index: number) => {
    const root = rootRef.current;
    if (!root) return;
    const scope = multi
      ? root.querySelector<HTMLElement>(`[data-question-panel="${currentIndex}"]`)
      : root;
    if (!scope) return;
    const inputs = scope.querySelectorAll<HTMLInputElement>('input[type="radio"], input[type="checkbox"]');
    inputs[index]?.focus({ preventScroll: true });
  }, [currentIndex, multi]);

  const announce = useCallback((text: string) => {
    setKeyboardAnnouncement((current) => ({ id: current.id + 1, text }));
  }, []);

  /**
   * 新问题自动聚焦：字段可能晚一帧或多帧渲染，用 ≤60 帧的有界 rAF 重试直到允许目标出现。
   * - 即使当前焦点在 composer 也接管（HITL 是打断语义）；
   * - 用户已在 Dock 内操作过则不再抢；每个 requestId 成功聚焦一次；
   * - 只在允许目标真正获得焦点后置 autoFocusedRequest，不用收起按钮兜底。
   */
  useEffect(() => {
    if (autoFocusedRequest.current === requestId) return;
    if (userInteracted.current) return;
    if (collapsed || disabled || expired || loading || loadFailed) return;
    let cancelled = false;
    let frame: number | undefined;
    let attempts = 0;
    setAutoFocusState((current) => (current === 'PENDING' ? current : 'PENDING'));
    const attempt = () => {
      if (cancelled) return;
      const active = document.activeElement;
      // 焦点已经在允许目标上（例如检查器关闭后由页面把焦点交还 Dock）：视为自动聚焦成功。
      if (active instanceof HTMLElement && active !== rootRef.current && rootRef.current?.contains(active)) {
        if (active.matches(FIELD_SELECTOR)) {
          autoFocusedRequest.current = requestId;
          setAutoFocusState('FOCUSED');
          return;
        }
        // 用户把焦点放在收起按钮等非回答目标：视为已操作，本请求不再抢。
        userInteracted.current = true;
        setAutoFocusState((current) => (current === 'PENDING' ? 'IDLE' : current));
        return;
      }
      if (focusFirstField()) {
        autoFocusedRequest.current = requestId;
        setAutoFocusState('FOCUSED');
        return;
      }
      attempts += 1;
      if (attempts < 60) frame = window.requestAnimationFrame(attempt);
      else setAutoFocusState('MISSED');
    };
    frame = window.requestAnimationFrame(attempt);
    return () => {
      cancelled = true;
      if (frame !== undefined) window.cancelAnimationFrame(frame);
    };
  }, [collapsed, disabled, expired, focusFirstField, loadFailed, loading, questions, requestId]);

  useEffect(() => {
    const focusDock = () => {
      setCollapsed(false);
      scheduleFocus(() => {
        if (!focusFirstField()) return;
        // 显式聚焦请求成功时同步可观察状态，避免检查器关闭后仍显示 MISSED。
        autoFocusedRequest.current = requestId;
        setAutoFocusState('FOCUSED');
      });
    };
    window.addEventListener(USER_INPUT_DOCK_FOCUS_EVENT, focusDock);
    return () => window.removeEventListener(USER_INPUT_DOCK_FOCUS_EVENT, focusDock);
  }, [focusFirstField, requestId, scheduleFocus]);

  const rememberDraft = (next: { optionId?: string; text?: string }) => {
    writeUserInputDraft(requestId, next);
  };

  const selectOption = (optionId: string) => {
    setSelectedOptionId(optionId);
    setValidation(undefined);
    rememberDraft({ optionId, text });
  };

  const changeText = (value: string) => {
    setText(value);
    setValidation(undefined);
    rememberDraft({ optionId: selectedOptionId, text: value });
  };

  const rememberMulti = useCallback((nextAnswers: Record<string, QuestionAnswer>, nextIndex: number, nextMaxVisited: number) => {
    writeUserInputDraft(requestId, {
      currentIndex: nextIndex,
      maxVisited: nextMaxVisited,
      answers: questions.map((question) => {
        const answer = nextAnswers[question.id] ?? { optionIds: [], text: '' };
        return {
          questionId: question.id,
          ...(answer.optionIds.length > 0 ? { optionIds: answer.optionIds } : {}),
          ...(answer.text ? { text: answer.text } : {}),
        };
      }),
    });
  }, [questions, requestId]);

  const clearQuestionError = (questionId: string) => {
    setQuestionErrors((current) => {
      if (!(questionId in current)) return current;
      const next = { ...current };
      delete next[questionId];
      return next;
    });
  };

  const selectMultiOption = (question: UserInputQuestion, optionId: string, checked: boolean) => {
    const answer = answersByQuestion[question.id] ?? { optionIds: [], text: '' };
    const optionIds = question.multiSelect
      ? (checked ? [...new Set([...answer.optionIds, optionId])] : answer.optionIds.filter((id) => id !== optionId))
      : [optionId];
    const nextAnswers = { ...answersByQuestion, [question.id]: { ...answer, optionIds } };
    setAnswersByQuestion(nextAnswers);
    clearQuestionError(question.id);
    rememberMulti(nextAnswers, currentIndex, maxVisited);
  };

  const changeMultiText = (question: UserInputQuestion, value: string) => {
    const answer = answersByQuestion[question.id] ?? { optionIds: [], text: '' };
    const nextAnswers = { ...answersByQuestion, [question.id]: { ...answer, text: value } };
    setAnswersByQuestion(nextAnswers);
    clearQuestionError(question.id);
    rememberMulti(nextAnswers, currentIndex, maxVisited);
  };

  /** 已访问题可回看；未访问题（index > maxVisited）不前进。 */
  const goTo = (index: number, allowUnvisited = false, focusPanel = false) => {
    const next = Math.min(Math.max(index, 0), questions.length - 1);
    if (!allowUnvisited && next > maxVisited) return;
    // 切题即让上一题挂起的聚焦 rAF 失效，避免旧回调在新题/新 tab 上抢焦点。
    cancelScheduledFocus();
    const nextVisited = Math.max(maxVisited, next);
    setCurrentIndex(next);
    setMaxVisited(nextVisited);
    setValidation(undefined);
    rememberMulti(answersByQuestion, next, nextVisited);
    // 键盘/按钮前进后旧题目 DOM 会卸载，焦点必须落到新题第一个可交互元素。
    if (focusPanel) {
      scheduleFocus(() => {
        // 只有目标面板仍是当前题时才聚焦（findFocusTarget 在 multi 下也会校验面板存在）。
        focusQuestion(next);
      });
    }
  };

  const goPrevious = () => {
    if (currentIndex > 0) goTo(currentIndex - 1, false, true);
  };

  const goNext = () => {
    const problem = validateQuestion(currentQuestion, answersByQuestion[currentQuestion.id]);
    if (problem) {
      setQuestionErrors((current) => ({ ...current, [currentQuestion.id]: problem }));
      scheduleFocus(() => focusQuestion(currentIndex));
      return;
    }
    clearQuestionError(currentQuestion.id);
    goTo(currentIndex + 1, true, true);
  };

  const isAnswered = (question: UserInputQuestion) => !validateQuestion(question, answersByQuestion[question.id]);

  const submit = async () => {
    if (disabled || snapshot.submitting) return;
    if (!canSubmit) {
      setValidation(VALIDATION_MESSAGE);
      focusFirstField();
      return;
    }
    setValidation(undefined);
    const ok = await onAnswer(selectedOptionId, allowFreeText ? text.trim() || undefined : undefined);
    if (ok) {
      clearUserInputDraft(requestId);
      // Dock 随回答成功卸载；把焦点交还给普通输入框，而不是落到 body。
      requestComposerFocus();
    }
  };

  /** 多题整体校验：任何一题不合法都不提交，跳到第一处错误并聚焦。 */
  const submitMulti = async () => {
    if (disabled || snapshot.submitting) return;
    const errors: Record<string, string> = {};
    questions.forEach((question) => {
      const problem = validateQuestion(question, answersByQuestion[question.id]);
      if (problem) errors[question.id] = problem;
    });
    const firstInvalid = questions.findIndex((question) => Boolean(errors[question.id]));
    if (firstInvalid >= 0) {
      setQuestionErrors(errors);
      setCurrentIndex(firstInvalid);
      // 提交校验跳转到第一处错误时，先把该题及之前可达题标记为已访，保证可回看/修改。
      const nextVisited = Math.max(maxVisited, firstInvalid);
      setMaxVisited(nextVisited);
      rememberMulti(answersByQuestion, firstInvalid, nextVisited);
      scheduleFocus(() => focusQuestion(firstInvalid));
      return;
    }
    setQuestionErrors({});
    const answers: UserInputAnswerItem[] = questions.map((question) => {
      const answer = answersByQuestion[question.id] ?? { optionIds: [], text: '' };
      return {
        questionId: question.id,
        ...(answer.optionIds.length > 0 ? { optionIds: answer.optionIds } : {}),
        ...(answer.text.trim() ? { text: answer.text.trim() } : {}),
      };
    });
    const ok = await onAnswer(undefined, undefined, answers);
    if (ok) {
      clearUserInputDraft(requestId);
      requestComposerFocus();
    }
  };

  const primaryAction = () => {
    if (multi && currentIndex < questions.length - 1) goNext();
    else if (multi) void submitMulti();
    else void submit();
  };

  const toggleCollapsed = () => {
    setCollapsed((value) => {
      if (value) scheduleFocus(focusFirstField);
      return !value;
    });
  };

  /** tablist roving tabindex：左右切题、Home/End 到首末已访题。 */
  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const enabled = questions.map((_, itemIndex) => itemIndex)
      .filter((itemIndex) => itemIndex <= maxVisited && !disabled);
    if (enabled.length === 0) return;
    let target: number;
    if (event.key === 'Home') target = enabled[0];
    else if (event.key === 'End') target = enabled[enabled.length - 1];
    else {
      const position = Math.max(enabled.indexOf(index), 0);
      const delta = event.key === 'ArrowRight' ? 1 : -1;
      target = enabled[Math.min(Math.max(position + delta, 0), enabled.length - 1)];
    }
    if (target !== currentIndex) goTo(target);
    scheduleFocus(() => tabRefs.current[target]?.focus());
  };

  /**
   * Dock 内键盘路径：
   * - 1-9 选择当前题选项（文本输入/输入法组合时不劫持）；
   * - Enter 前进/最后一题提交；按钮保留浏览器原生激活；
   * - Escape 收起并保留草稿，桌面与移动一致；
   * - Ctrl/Cmd+Enter 始终提交当前题/全部回答。
   */
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    const target = event.target as HTMLElement | null;

    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      primaryAction();
      return;
    }

    if (event.key === 'Escape' && !event.altKey) {
      event.preventDefault();
      setCollapsed(true);
      collapseRef.current?.focus({ preventScroll: true });
      return;
    }

    if (event.altKey || event.ctrlKey || event.metaKey) return;

    if (/^[1-9]$/.test(event.key) && !isTypingTarget(target)) {
      if (disabled) return;
      const optionIndex = Number(event.key) - 1;
      const option = currentQuestion.options[optionIndex];
      if (!option) return;
      event.preventDefault();
      if (multi) {
        selectMultiOption(currentQuestion, option.id, !currentAnswer.optionIds.includes(option.id));
      } else {
        selectOption(option.id);
      }
      announce(`已选择：${option.label}`);
      scheduleFocus(() => focusOption(optionIndex));
      return;
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      if (isTypingTarget(target) || isNativeActivationTarget(target)) return;
      if (disabled) return;
      event.preventDefault();
      primaryAction();
    }
  };

  const openRunningRun = () => {
    if (!conflictPath) return;
    if (onOpenRunningRun) onOpenRunningRun(conflictPath);
    else window.location.assign(conflictPath);
  };

  const pillTone: BadgeTone = snapshot.submitting ? 'info' : expired ? 'neutral' : error ? 'danger' : loading ? 'info' : 'warning';
  // 并发会话门不是“回答未提交”；回答保存后的续跑冲突在标记行展示，Dock 只显示任务进行中。
  const pillLabel = snapshot.submitting ? '正在继续…' : expired ? '已过期'
    : error ? (conflictDetails ? '已有任务进行中' : '回答未提交') : loading ? '正在加载问题…' : '等待你的回答';
  const liveMessage = snapshot.submitting ? '正在继续执行。' : expired ? '问题已过期，无法回答。'
    : error ? `${conflictDetails ? '已有任务进行中。' : '回答未提交。'}${error.message}` : '';
  const keyboardHint = currentQuestion.options.length > 0 ? '1-9 选择选项，' : '';
  const hintText = expired ? '问题已过期，无法回答。' : error?.locked ? '错误原因见上方提示。'
    : conflictDetails ? '已有任务进行中，等待结束或停止后可重试。'
      : error ? '回答没有提交成功，可重试或停止运行。'
        : multi
          ? `${currentIndex < questions.length - 1 ? '逐题回答，当前题完成后进入下一题。' : '检查全部回答后提交。'}键盘：${keyboardHint}Enter ${currentIndex < questions.length - 1 ? '下一题' : '提交'}，Esc 收起。`
          : `回答后从原步骤继续。键盘：${keyboardHint}Enter 提交，Esc 收起。`;

  return <section ref={rootRef} className={`${styles.dock} ${collapsed ? styles.collapsed : ''}`}
    id="user-input-dock" data-user-input-dock data-testid="user-input-dock" aria-label="回答 Agent 的问题"
    data-hitl-autofocus={autoFocusState}
    aria-keyshortcuts="1 2 3 4 5 6 7 8 9 Enter Escape Control+Enter Meta+Enter"
    aria-busy={snapshot.submitting || loading}
    onPointerDownCapture={() => { userInteracted.current = true; cancelScheduledFocus(); }}
    onKeyDownCapture={() => { userInteracted.current = true; cancelScheduledFocus(); }}
    onKeyDown={onKeyDown}>
    <div className={styles.head}>
      <Badge tone={pillTone} dot>{pillLabel}</Badge>
      {expiryLabel && <span className={styles.expiry}>{expiryLabel}</span>}
      <IconButton ref={collapseRef} size="sm" className={styles.collapse} aria-expanded={!collapsed}
        aria-controls="user-input-dock-body" label={collapsed ? '展开回答面板' : '收起回答面板'}
        title={collapsed ? '展开回答面板' : '收起回答面板'} onClick={toggleCollapsed}>
        <ChevronDown size={16} aria-hidden="true" />
      </IconButton>
    </div>

    {!collapsed && <>
      {multi && !expired && !loading && !loadFailed && <div className={styles.stepperHead}>
        <p className={styles.stepLabel}>第 {Math.min(currentIndex + 1, questions.length)} / {questions.length} 题</p>
        {questions.length > 1 && <div className={styles.tabs} role="tablist" aria-label="问题进度">
          {questions.map((question, index) => {
            const answered = isAnswered(question);
            const current = index === currentIndex;
            const status = [answered ? '已回答' : undefined, current ? '当前题' : undefined]
              .filter(Boolean).join('，');
            const label = [`第 ${index + 1} 题`, question.header, status].filter(Boolean).join('，');
            return <button key={question.id} type="button" role="tab"
              ref={(node) => { tabRefs.current[index] = node; }}
              id={`user-input-tab-${requestId}-${index}`}
              aria-selected={current}
              aria-current={current ? 'step' : undefined}
              aria-controls={`user-input-panel-${requestId}`}
              aria-label={label}
              title={label}
              tabIndex={current ? 0 : -1}
              className={`${styles.tab} ${questionErrors[question.id] ? styles.tabError : ''}`}
              disabled={disabled || index > maxVisited}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              onClick={() => goTo(index)}>
              {index + 1}
              {answered
                ? <span className={styles.tabCheck} aria-hidden="true">✓</span>
                : questionErrors[question.id] && <span className={styles.tabErrorMark} aria-hidden="true">!</span>}
            </button>;
          })}
        </div>}
      </div>}

      <div className={styles.body} id="user-input-dock-body">
        {loadFailed && <InlineNotice tone="error" title="无法加载问题详情。" actions={
          <Button size="sm" variant="secondary" leadingIcon={<RefreshCw size={13} aria-hidden="true" />} onClick={onRetryLoad}>重试</Button>
        }>请重试，或先停止该运行。</InlineNotice>}

        {loading && <Skeleton lines={1} label="正在加载问题…" />}

        {expired
          ? <p className={styles.expiredNote}>问题已过期，无法回答。可以停止该运行。</p>
          : <>
            {multi
              ? <div id={`user-input-panel-${requestId}`} role="tabpanel" tabIndex={0}
                aria-labelledby={questions.length > 1 ? `user-input-tab-${requestId}-${currentIndex}` : undefined}
                data-question-panel={currentIndex} className={styles.questionPanel}>
                {currentQuestion.header && <p className={styles.questionHeader}>{currentQuestion.header}</p>}
                <h2 className={styles.question}>{currentQuestion.question}</h2>
                <p className={styles.note}>回答后从原步骤继续，已执行的工具不会重复。</p>

                {currentQuestion.options.length > 0 && <fieldset className={styles.options} disabled={disabled}
                  aria-describedby={questionError ? questionErrorId : undefined}>
                  <legend className="sr-only">{currentQuestion.multiSelect ? '选择多个回答' : '选择一个回答'}</legend>
                  {currentQuestion.options.map((option) => {
                    const checked = currentAnswer.optionIds.includes(option.id);
                    return <label key={option.id} className={`${styles.option} ${checked ? styles.optionSelected : ''}`}>
                      <input type={currentQuestion.multiSelect ? 'checkbox' : 'radio'}
                        name={`user-input-${requestId}-${currentQuestion.id}`} value={option.id}
                        checked={checked} disabled={disabled}
                        aria-invalid={questionError ? true : undefined}
                        aria-describedby={option.description ? `user-input-option-${requestId}-${currentQuestion.id}-${option.id}` : undefined}
                        onChange={(event) => selectMultiOption(currentQuestion, option.id, event.target.checked)} />
                      <span>
                        <strong>{option.label}</strong>
                        {option.description && <small id={`user-input-option-${requestId}-${currentQuestion.id}-${option.id}`}>{option.description}</small>}
                      </span>
                    </label>;
                  })}
                </fieldset>}

                {currentQuestion.allowOther && <div className={styles.freeText}>
                  <label htmlFor={`user-input-text-${requestId}-${currentQuestion.id}`}>
                    {currentQuestion.options.length > 0 ? '其他回答（可选）' : '回答'}
                  </label>
                  <textarea id={`user-input-text-${requestId}-${currentQuestion.id}`}
                    value={currentAnswer.text} disabled={disabled} maxLength={2000} rows={2}
                    placeholder={currentQuestion.options.length > 0 ? '可在此填写你的回答（可选）' : '输入你的回答…'}
                    aria-invalid={questionError ? true : undefined}
                    aria-describedby={questionError ? questionErrorId : undefined}
                    onChange={(event) => changeMultiText(currentQuestion, event.target.value)} />
                </div>}

                {currentQuestion.options.length === 0 && !currentQuestion.allowOther && <p className={styles.expiredNote}>这个问题没有提供可回答的选项，请停止该运行后重试。</p>}

                {questionError && <div id={questionErrorId}><InlineNotice tone="error">{questionError}</InlineNotice></div>}
              </div>
              : <>
                <h2 className={styles.question}>{snapshot.question || 'Agent 正在等待你的回答'}</h2>
                <p className={styles.note}>回答后从原步骤继续，已执行的工具不会重复。</p>

                {options.length > 0 && <fieldset className={styles.options} disabled={disabled}>
                  <legend className="sr-only">选择一个回答</legend>
                  {options.map((option) => <label key={option.id}
                    className={`${styles.option} ${selectedOptionId === option.id ? styles.optionSelected : ''}`}>
                    <input type="radio" name={`user-input-${requestId}`} value={option.id}
                      checked={selectedOptionId === option.id} disabled={disabled}
                      aria-describedby={option.description ? `user-input-option-${requestId}-${option.id}` : undefined}
                      onChange={() => selectOption(option.id)} />
                    <span>
                      <strong>{option.label}</strong>
                      {option.description && <small id={`user-input-option-${requestId}-${option.id}`}>{option.description}</small>}
                    </span>
                  </label>)}
                </fieldset>}

                {allowFreeText && <Textarea id={`user-input-text-${requestId}`}
                  label={options.length > 0 ? '补充说明（可选）' : '回答'} value={text} disabled={disabled} maxLength={2000}
                  rows={2} placeholder={options.length > 0 ? '可在此填写你的回答（可选）' : '输入你的回答…'}
                  onChange={(event) => changeText(event.target.value)} />}

                {options.length === 0 && !allowFreeText && <p className={styles.expiredNote}>这个问题没有提供可回答的选项，请停止该运行后重试。</p>}
              </>}
            {!multi && validation && <InlineNotice tone="error">{validation}</InlineNotice>}
            {error && <div ref={alertRef} tabIndex={-1}>
              <InlineNotice tone="error" title={conflictDetails ? '已有任务进行中。' : '回答未提交。'} actions={
                conflictPath && <Button size="sm" variant="secondary" onClick={openRunningRun}>打开正在运行的任务</Button>
              }>{error.message}</InlineNotice>
            </div>}
          </>}
      </div>

      <div className={styles.foot}>
        <p className={styles.hint}>{hintText}</p>
        <div className={styles.actions}>
          <Button size="sm" variant="ghost" onClick={() => { requestComposerFocus(); onStop(); }}
            disabled={cancelling} loading={cancelling} loadingLabel="正在停止…"
            leadingIcon={<Square size={13} fill="currentColor" aria-hidden="true" />}>
            停止运行
          </Button>
          {error?.locked
            ? <Button size="sm" variant="secondary" onClick={onRefreshStatus}
              leadingIcon={<RefreshCw size={14} aria-hidden="true" />}>刷新问题状态</Button>
            : !expired && (multi
              ? <>
                <Button size="sm" variant="ghost" onClick={goPrevious} disabled={disabled || currentIndex === 0}>上一题</Button>
                {currentIndex < questions.length - 1
                  ? <Button size="sm" variant="secondary" data-hitl-primary onClick={goNext} disabled={disabled}>下一题</Button>
                  : <Button variant="primary" data-hitl-primary onClick={() => { void submitMulti(); }}
                    disabled={snapshot.submitting || loading || loadFailed}
                    loading={snapshot.submitting} loadingLabel="正在继续…">
                    {error?.retryable ? '重试提交' : '提交全部回答'}
                  </Button>}
              </>
              : <Button variant="primary" data-hitl-primary onClick={() => { void submit(); }}
                disabled={snapshot.submitting || loading || loadFailed}
                loading={snapshot.submitting} loadingLabel="正在继续…">
                {error?.retryable ? '重试提交' : '提交回答'}
              </Button>)}
        </div>
      </div>
    </>}

    <p className="sr-only" aria-live="polite">{liveMessage}</p>
    <p className="sr-only" aria-live="polite" aria-atomic="true">
      <span key={keyboardAnnouncement.id}>{keyboardAnnouncement.text}</span>
    </p>
  </section>;
}
