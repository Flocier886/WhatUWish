import type { AgentSummary, ConversationSnapshot, ImageGenerationWorkbenchCommand, RunReplay, RunSummary, RuntimeEvent, SessionSummary, StartRunCommand } from '@/domain/runtime/types';

export interface RuntimeDataSource {
  listSessions(): Promise<SessionSummary[]>;
  createSession(): Promise<SessionSummary>;
  getConversation(sessionId: string): Promise<ConversationSnapshot>;
  listAgents(): Promise<AgentSummary[]>;
  startRun(command: StartRunCommand): Promise<RunSummary>;
  startImageGenerationRun?(command: ImageGenerationWorkbenchCommand): Promise<RunSummary>;
  subscribeRunEvents(runId: string, listener: (event: RuntimeEvent) => void, signal: AbortSignal): Promise<void>;
  listRuns(sessionId: string): Promise<RunSummary[]>;
  getRunReplay(runId: string): Promise<RunReplay>;
}
