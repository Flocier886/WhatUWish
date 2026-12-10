package com.flocier.domain.agent.ledger.reconcile;

import lombok.Getter;
import lombok.extern.slf4j.Slf4j;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/**
 * 一次启动对账的汇总结果。
 *
 * <p>只记录计数、时间与失败范围；不保存 Run/Tool 正文、请求体或任何凭据。</p>
 */
@Slf4j
@Getter
public final class ReconcileReport {

    private final Instant startedAt = Instant.now();
    private Instant finishedAt;
    private Instant cutoff;

    private int runScanned;
    private int runConverged;
    private int toolScanned;
    private int toolConverged;
    private int sessionScanned;
    private int sessionConverged;

    private final List<String> errors = new ArrayList<>();

    void setCutoff(Instant cutoff) {
        this.cutoff = cutoff;
    }

    void setFinishedAt(Instant finishedAt) {
        this.finishedAt = finishedAt;
    }

    void addRunScanned(int count) {
        this.runScanned += count;
    }

    void addRunConverged(int count) {
        this.runConverged += count;
    }

    void addToolScanned(int count) {
        this.toolScanned += count;
    }

    void addToolConverged(int count) {
        this.toolConverged += count;
    }

    void addSessionScanned(int count) {
        this.sessionScanned += count;
    }

    void addSessionConverged(int count) {
        this.sessionConverged += count;
    }

    public boolean hasErrors() {
        return !errors.isEmpty();
    }

    /** 记录失败范围；异常消息截断且去掉换行，避免日志被正文污染。 */
    void addError(String scope, Exception error) {
        String type = error == null ? "unknown" : error.getClass().getSimpleName();
        String message = error == null ? "" : sanitize(error.getMessage());
        String entry = scope + ": " + type + (message.isEmpty() ? "" : ": " + message);
        errors.add(entry);
        log.warn("ledger reconcile step failed, scope={}, errorType={}, errorMessage={}", scope, type, message);
    }

    private String sanitize(String message) {
        if (message == null) {
            return "";
        }
        String singleLine = message.replace('\n', ' ').replace('\r', ' ').trim();
        return singleLine.length() <= 200 ? singleLine : singleLine.substring(0, 200);
    }
}
