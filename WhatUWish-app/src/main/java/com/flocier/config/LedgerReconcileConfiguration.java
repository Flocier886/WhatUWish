package com.flocier.config;

import com.flocier.domain.agent.ledger.reconcile.LedgerReconcilePort;
import com.flocier.domain.agent.ledger.reconcile.OrphanRunReconciler;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.time.Instant;

/**
 * 启动对账装配。
 *
 * <p>仅在持久化账本（MySQL）且 {@code ledger.reconcile.enabled} 未关闭时执行一次。
 * 单实例默认开启；多实例滚动发布必须显式配置 {@code ledger.reconcile.enabled=false}，
 * 避免误收敛其它实例仍在执行的任务。</p>
 */
@Slf4j
@Configuration
@ConditionalOnProperty(prefix = "ledger.persistence", name = "type", havingValue = "mysql")
public class LedgerReconcileConfiguration {

    @Bean
    @ConditionalOnProperty(prefix = "ledger.reconcile", name = "enabled",
            havingValue = "true", matchIfMissing = true)
    public OrphanRunReconciler orphanRunReconciler(
            LedgerReconcilePort ledgerReconcilePort,
            @Value("${ledger.reconcile.grace-seconds:300}") long graceSeconds,
            @Value("${ledger.reconcile.batch-size:500}") int batchSize,
            @Value("${ledger.reconcile.max-pages:200}") int maxPages) {
        return new OrphanRunReconciler(ledgerReconcilePort, graceSeconds, batchSize, maxPages);
    }

    @Bean
    @ConditionalOnProperty(prefix = "ledger.reconcile", name = "enabled",
            havingValue = "true", matchIfMissing = true)
    public ApplicationRunner orphanRunReconcileRunner(OrphanRunReconciler orphanRunReconciler) {
        return args -> {
            try {
                orphanRunReconciler.reconcile(Instant.now());
            } catch (RuntimeException e) {
                // 对账失败不阻断应用启动；异常信息只记录类型，不打印正文/密钥。
                log.warn("ledger reconcile startup skipped, errorType={}", e.getClass().getSimpleName());
            }
        };
    }
}
