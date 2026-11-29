import type { AgentSummary, CancelRunResult, ConversationSnapshot, DeleteSessionResult, DesktopControlPayload, RunReplay, RunSummary, RuntimeEvent, SessionPage, SessionSummary, StartRunCommand } from '@/domain/runtime/types';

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
}
