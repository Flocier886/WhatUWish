package com.flocier.config;

import com.flocier.domain.agent.ledger.reconcile.LedgerReconcilePort;
import com.flocier.domain.agent.ledger.reconcile.OrphanRunReconciler;
import org.junit.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** 启动对账开关：MySQL 单实例默认开启；关闭开关或内存账本不装配执行器。 */
public class LedgerReconcileConfigurationTest {

    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withUserConfiguration(LedgerReconcileConfiguration.class, PortStubConfiguration.class)
            .withPropertyValues("ledger.persistence.type=mysql");

    @Test
    public void enabledByDefaultForMysqlLedger() {
        runner.run(context -> {
            assertThat(context).hasSingleBean(OrphanRunReconciler.class);
            assertThat(context).hasBean("orphanRunReconcileRunner");
        });
    }

    @Test
    public void disabledSwitchSkipsReconcilerAndRunner() {
        runner.withPropertyValues("ledger.reconcile.enabled=false").run(context -> {
            assertThat(context).doesNotHaveBean(OrphanRunReconciler.class);
            assertThat(context).doesNotHaveBean("orphanRunReconcileRunner");
        });
    }

    @Test
    public void memoryLedgerSkipsReconcilerEvenWhenEnabled() {
        runner.withPropertyValues("ledger.reconcile.enabled=true", "ledger.persistence.type=memory")
                .run(context -> {
                    assertThat(context).doesNotHaveBean(OrphanRunReconciler.class);
                    assertThat(context).doesNotHaveBean("orphanRunReconcileRunner");
                });
    }

    @Configuration
    static class PortStubConfiguration {

        @Bean
        LedgerReconcilePort ledgerReconcilePort() {
            return new LedgerReconcilePort() {
                @Override
                public List<RunningRun> findRunningRunsStartedBefore(Instant cutoff, long afterId, int limit) {
                    return List.of();
                }

                @Override
                public int cancelRunningRun(String runId, String errorCode, String errorMessage,
                                            Instant finishedAt, Long durationMs) {
                    return 0;
                }

                @Override
                public List<RunningTool> findRunningToolsWithTerminalRun(Instant cutoff, long afterId, int limit) {
                    return List.of();
                }

                @Override
                public int failRunningTool(String toolInvocationId, String errorCode, String errorMessage,
                                           Instant finishedAt) {
                    return 0;
                }

                @Override
                public List<SessionMismatch> findSessionsWithAggregateMismatch(long afterId, int limit) {
                    return List.of();
                }

                @Override
                public SessionAggregate loadSessionRunAggregate(String sessionId) {
                    return null;
                }

                @Override
                public int updateSessionRunAggregate(String sessionId, int runCount, int finishedRunCount,
                                                     int failedRunCount, String status, Instant updatedAt) {
                    return 0;
                }
            };
        }
    }
}
