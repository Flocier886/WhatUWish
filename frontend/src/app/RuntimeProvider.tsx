import { createContext, useContext, useMemo, useRef, type PropsWithChildren } from 'react';
import { RuntimeEventApiDataSource } from '@/gateways/RuntimeEventApiDataSource';
import type { RuntimeDataSource } from '@/gateways/RuntimeDataSource';
import { SessionProvider, useSessionContext, type SessionBridge } from './providers/SessionProvider';
import { RunStreamProvider, useRunStreamContext } from './providers/RunStreamProvider';
import { ComposerProvider, useComposerContext } from './providers/ComposerProvider';
import { WorkspaceProvider } from './providers/WorkspaceProvider';
import { QueryProvider } from './query/QueryProvider';
import type { RuntimeContextValue } from './providers/types';

export type {
  SessionViewState, StartRunResult, CreateSessionResult, RunResolution, SessionMutationOutcome,
  SessionDeleteOutcome, SessionDeletionImpact, CancelRunOutcome, UserInputAnswerTarget,
  AnswerUserInputOutcome, UserInputQueryState,
} from './providers/types';

export type { SessionBridge } from './providers/SessionProvider';
export type { SessionContextValue } from './providers/SessionProvider';
export type { RunStreamContextValue } from './providers/RunStreamProvider';
export type { ComposerContextValue } from './providers/ComposerProvider';
export type { WorkspaceContextValue } from './providers/WorkspaceProvider';

const RuntimeContext = createContext<RuntimeContextValue | undefined>(undefined);
const defaultDataSource = new RuntimeEventApiDataSource();

/**
 * 向后兼容 facade：字段与拆分前逐项一致。
 * 现有页面可继续使用；新代码优先消费 useSessionContext / useRunStreamContext /
 * useComposerContext / useWorkspaceContext。
 */
function RuntimeCompat({ children }: PropsWithChildren) {
  const session = useSessionContext();
  const run = useRunStreamContext();
  const composer = useComposerContext();

  // 会话 id 的权威来源是 SessionProvider；RunStream 内部同名字段只用于 reducer 历史兼容。
  const state = useMemo(() => ({ ...run.state, activeSessionId: session.sessionId }),
    [run.state, session.sessionId]);

  const value = useMemo<RuntimeContextValue>(() => ({
    state,
    sessionViewState: session.sessionViewState,
    startRun: composer.startRun,
    selectRun: run.selectRun,
    refreshAgents: run.refreshAgents,
    refreshRuns: run.refreshRuns,
    loadReplay: run.loadReplay,
    resolveRun: run.resolveRun,
    sessions: session.sessions,
    sessionSummaries: session.sessionSummaries,
    sessionList: session.sessionList,
    sessionListActive: session.sessionListActive,
    sessionsSearching: session.sessionsSearching,
    sessionsLoading: session.sessionsLoading,
    sessionsError: session.sessionsError,
    sessionArchivedView: session.sessionArchivedView,
    sessionLifecycleEnabled: session.sessionLifecycleEnabled,
    searchSessions: session.searchSessions,
    setSessionArchivedView: session.setSessionArchivedView,
    refreshSessions: session.refreshSessions,
    updateSession: session.updateSession,
    deleteSession: session.deleteSession,
    loadSessionDeletionImpact: session.loadSessionDeletionImpact,
    cancelRun: run.cancelRun,
    cancellingRunIds: run.cancellingRunIds,
    unstoppableRunIds: run.unstoppableRunIds,
    cancelErrors: run.cancelErrors,
    sessionsHasMore: session.sessionsHasMore,
    sessionsLoadingMore: session.sessionsLoadingMore,
    loadMoreSessions: session.loadMoreSessions,
    runsHasMore: run.runsHasMore,
    runsLoadingEarlier: run.runsLoadingEarlier,
    loadEarlierRuns: run.loadEarlierRuns,
    selectSession: session.selectSession,
    createSession: session.createSession,
    createSessionResult: session.createSessionResult,
    desktopControls: run.desktopControls,
    completeDesktopControl: run.completeDesktopControl,
    userInputsByRequestId: run.userInputsByRequestId,
    userInputQueryByRunId: run.userInputQueryByRunId,
    answeringRequestIds: run.answeringRequestIds,
    answerErrorsByRequestId: run.answerErrorsByRequestId,
    lastAnsweredRequestId: run.lastAnsweredRequestId,
    refreshUserInputs: run.refreshUserInputs,
    answerUserInput: run.answerUserInput,
    resumeAnsweredUserInput: run.resumeAnsweredUserInput,
  }), [state, session, run, composer.startRun]);

  return <RuntimeContext.Provider value={value}>{children}</RuntimeContext.Provider>;
}

/** 组合根注入 RunStream 需要的会话能力；子 Provider 不互相读取内部 Context。 */
function RunStreamHost({ dataSource, bridge, children }: PropsWithChildren<{
  dataSource: RuntimeDataSource;
  bridge: { current: SessionBridge };
}>) {
  const session = useSessionContext();
  return <RunStreamProvider dataSource={dataSource} sessionId={session.sessionId} bridge={bridge}
    ensureSessionForRun={session.ensureSessionForRun} onRunStarted={session.refreshSessions}>
    {children}
  </RunStreamProvider>;
}

function ComposerHost({ children }: PropsWithChildren) {
  const run = useRunStreamContext();
  return <ComposerProvider agents={run.state.agents} sendRun={run.startRun}>{children}</ComposerProvider>;
}

/**
 * Provider 组合根：AuthProvider 在路由守卫外，仍由 ProtectedWorkspace 组合。
 * 切会话只更新 Context 值，不重建 Provider 树。
 */
export function RuntimeProvider({ children, dataSource = defaultDataSource }: PropsWithChildren<{ dataSource?: RuntimeDataSource }>) {
  const bridge = useRef<SessionBridge>({});
  return <QueryProvider>
    <SessionProvider dataSource={dataSource} bridge={bridge}>
      <RunStreamHost dataSource={dataSource} bridge={bridge}>
        <ComposerHost>
          <WorkspaceProvider>
            <RuntimeCompat>{children}</RuntimeCompat>
          </WorkspaceProvider>
        </ComposerHost>
      </RunStreamHost>
    </SessionProvider>
  </QueryProvider>;
}

export function useRuntimeContext(): RuntimeContextValue {
  const context = useContext(RuntimeContext);
  if (!context) throw new Error('useRuntimeContext 必须在 RuntimeProvider 中使用。');
  return context;
}
