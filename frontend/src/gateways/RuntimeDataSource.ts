import type { AgentSummary, CancelRunResult, ConversationSnapshot, DeleteSessionResult, DesktopControlPayload, RunReplay, RunSummary, RuntimeEvent, SessionPage, SessionSummary, StartRunCommand, UserInputRequest } from '@/domain/runtime/types';

/** T-09 HITL：回答命令与续跑确认；optionId 与 text 至少一个非空。 */
export interface UserInputAnswerCommand {
  optionId?: string;
  text?: string;
}

export interface UserInputAnswerAck {
  requestId: string;
  status: 'ANSWERED';
  resumeRequestId: string;
}

/** T-03 会话列表查询；q/archived 仅在 sessionLifecycle 能力开启时有意义。 */
export interface ListSessionsOptions {
  q?: string;
  archived?: boolean;
  after?: string;
  limit?: number;
}

/** PATCH 会话：三个字段都可选，但调用方必须至少给出一个。 */
export interface SessionUpdatePatch {
  title?: string;
  pinned?: boolean;
  archived?: boolean;
}

export interface RuntimeDataSource {
  listSessions(options?: ListSessionsOptions): Promise<SessionPage>;
  createSession(): Promise<SessionSummary>;
  updateSession(sessionId: string, patch: SessionUpdatePatch): Promise<SessionSummary>;
  deleteSession(sessionId: string): Promise<DeleteSessionResult>;
  getConversation(sessionId: string, after?: string, limit?: number): Promise<ConversationSnapshot>;
  listAgents(): Promise<AgentSummary[]>;
  startRun(command: StartRunCommand): Promise<RunSummary>;
  cancelRun(runId: string): Promise<CancelRunResult>;
  subscribeRunEvents(runId: string, listener: (event: RuntimeEvent) => void, signal: AbortSignal): Promise<void>;
  listRuns(sessionId: string): Promise<RunSummary[]>;
  getRunReplay(runId: string): Promise<RunReplay>;
  listDesktopControls?(sessionId: string): Promise<DesktopControlPayload[]>;
  completeDesktopControl?(sessionId: string, controlId: string): Promise<DesktopControlPayload>;
  resumeDesktopControl?(sessionId: string, resumeRequestId: string, agentId: string): Promise<RunSummary>;
  /** T-09 HITL：查询 Run 的问题、回答并续跑；Demo/Fake source 可不实现。 */
  listUserInputs?(runId: string): Promise<UserInputRequest[]>;
  answerUserInput?(sessionId: string, requestId: string, answer: UserInputAnswerCommand): Promise<UserInputAnswerAck>;
  resumeUserInput?(sessionId: string, resumeRequestId: string, agentId?: string): Promise<RunSummary>;
}
