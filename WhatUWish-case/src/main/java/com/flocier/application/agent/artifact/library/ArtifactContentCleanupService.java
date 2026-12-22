package com.flocier.application.agent.artifact.library;

import com.flocier.domain.agent.artifact.content.ArtifactContentLocator;
import com.flocier.domain.agent.artifact.content.ArtifactContentRemover;
import com.flocier.domain.agent.artifact.library.ArtifactContentCleanup;
import com.flocier.domain.agent.artifact.library.ArtifactLibraryRepository;
import com.flocier.domain.agent.artifact.version.ArtifactVersionHistory;
import com.flocier.domain.agent.ledger.model.entity.ArtifactLedgerEntity;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 软删除产物对象存储清理任务：可重试、幂等、不误删未软删或共享对象。
 *
 * <p>只处理 {@code deleted=1} 且尚未写清理标记的账本行；对当前对象与 ext 中保留的
 * 历史版本对象逐个检查是否仍被其他未软删产物引用。全部对象删除成功后在既有
 * {@code ext_json} 写 {@code contentCleanedAt}；因共享被保留时写
 * {@code contentCleanupRetainedSharedAt}；任一步失败不写标记，下一轮重试。
 * 不修改账本行删除状态与 storage 定位。</p>
 */
@Slf4j
@Service
public class ArtifactContentCleanupService {

    private final ArtifactLibraryRepository libraryRepository;
    private final ArtifactContentRemover remover;
    private final int batchSize;

    public ArtifactContentCleanupService(
            ArtifactLibraryRepository libraryRepository,
            ArtifactContentRemover remover,
            @Value("${artifact.library.content-cleanup-batch-size:100}") int batchSize) {
        this.libraryRepository = libraryRepository;
        this.remover = remover;
        this.batchSize = Math.max(1, Math.min(batchSize, 100));
    }

    /** 定时入口：单轮异常不向调度器抛出；下一轮自然重试。 */
    @Scheduled(fixedDelayString = "${artifact.library.content-cleanup-interval-ms:3600000}",
            initialDelayString = "${artifact.library.content-cleanup-initial-delay-ms:300000}")
    public void scheduledCleanup() {
        try {
            CleanupResult result = cleanupNow();
            if (result.cleaned() > 0 || result.retainedShared() > 0 || result.failed() > 0) {
                log.info("artifact content cleanup, scanned={}, cleaned={}, retainedShared={}, failed={}",
                        result.scanned(), result.cleaned(), result.retainedShared(), result.failed());
            }
        } catch (RuntimeException failure) {
            log.warn("artifact content cleanup skipped, errorType={}", failure.getClass().getSimpleName());
        }
    }

    /** 执行一轮清理并返回统计；对同一条记录重复调用安全（对象删除幂等、标记只写一次）。 */
    public CleanupResult cleanupNow() {
        List<ArtifactLedgerEntity> candidates = libraryRepository.findContentCleanupCandidates(batchSize);
        int cleaned = 0;
        int retainedShared = 0;
        int failed = 0;
        for (ArtifactLedgerEntity candidate : candidates) {
            if (candidate == null || !Integer.valueOf(1).equals(candidate.getDeleted())
                    || StringUtils.isBlank(candidate.getArtifactId())
                    || ArtifactContentCleanup.alreadyHandled(candidate.getExt())) {
                continue;
            }
            Outcome outcome = cleanupOne(candidate);
            switch (outcome) {
                case CLEANED -> cleaned++;
                case RETAINED_SHARED -> retainedShared++;
                case FAILED -> failed++;
            }
        }
        return new CleanupResult(candidates.size(), cleaned, retainedShared, failed);
    }

    private Outcome cleanupOne(ArtifactLedgerEntity artifact) {
        Map<String, ArtifactContentLocator> locators = locators(artifact);
        boolean retained = false;
        boolean failed = false;
        for (ArtifactContentLocator locator : locators.values()) {
            if (libraryRepository.hasActiveContentReference(artifact.getArtifactId(),
                    locator.getStorageKey(), locator.getStorageRef())) {
                retained = true;
                continue;
            }
            try {
                remover.remove(locator);
            } catch (RuntimeException failure) {
                failed = true;
                log.warn("artifact content cleanup failed, artifactId={}, storageType={}, errorType={}",
                        artifact.getArtifactId(), locator.getStorageType(), failure.getClass().getSimpleName());
            }
        }
        if (failed) {
            return Outcome.FAILED;
        }
        try {
            if (retained) {
                libraryRepository.markContentCleanupRetainedShared(artifact.getArtifactId(), Instant.now());
                return Outcome.RETAINED_SHARED;
            }
            libraryRepository.markContentCleaned(artifact.getArtifactId(), Instant.now());
            return Outcome.CLEANED;
        } catch (RuntimeException failure) {
            log.warn("artifact cleanup marker write failed, artifactId={}, errorType={}",
                    artifact.getArtifactId(), failure.getClass().getSimpleName());
            return Outcome.FAILED;
        }
    }

    /** 当前对象 + ext.supersededVersions 中历史版本对象；按 object key 去重，顺序稳定。 */
    private Map<String, ArtifactContentLocator> locators(ArtifactLedgerEntity artifact) {
        Map<String, ArtifactContentLocator> result = new LinkedHashMap<>();
        ArtifactContentLocator current = new ArtifactContentLocator(artifact.getStorageType(),
                artifact.getStorageKey(), artifact.getStorageRef());
        if (!current.isEmpty() && StringUtils.isNotBlank(current.preferredKey())) {
            result.put(current.preferredKey(), current);
        }
        Object rawVersions = artifact.getExt() == null
                ? null : artifact.getExt().get(ArtifactVersionHistory.SUPERSEDED_VERSIONS_KEY);
        if (rawVersions instanceof List<?> versions) {
            for (Object raw : versions) {
                if (!(raw instanceof Map<?, ?> snapshot)) {
                    continue;
                }
                Object keyValue = snapshot.get("storageKey");
                String key = keyValue == null ? null : StringUtils.trimToNull(String.valueOf(keyValue));
                if (key == null || result.containsKey(key)) {
                    continue;
                }
                result.put(key, new ArtifactContentLocator(artifact.getStorageType(), key, null));
            }
        }
        return result;
    }

    private enum Outcome {
        CLEANED, RETAINED_SHARED, FAILED
    }

    public record CleanupResult(int scanned, int cleaned, int retainedShared, int failed) {
    }
}
