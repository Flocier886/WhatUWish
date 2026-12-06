package com.flocier.domain.agent.runtime.artifact.registry;

import org.apache.commons.lang3.StringUtils;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

/**
 * 单次 Agent run 内 artifact 的唯一运行期事实源。
 * 数据库 ledger 是持久化历史，不能反过来替代本登记簿的当前调用归属。
 */
public class ArtifactRuntimeRegistry {
    private final List<ArtifactRuntimeBinding> bindings = new ArrayList<>();

    public synchronized ArtifactRuntimeBinding register(ArtifactRuntimeSource source, ArtifactRuntimeDescriptor descriptor) {
        if (source == null || descriptor == null || !descriptor.hasStableLocation()) {
            return null;
        }
        ArtifactRuntimeBinding candidate = ArtifactRuntimeBinding.builder().source(source).descriptor(descriptor).build();
        for (ArtifactRuntimeBinding existing : bindings) {
            if (sameIdentity(existing, candidate)) {
                return existing;
            }
        }
        bindings.add(candidate);
        return candidate;
    }

    public synchronized List<ArtifactRuntimeBinding> registerAll(ArtifactRuntimeSource source,
                                                                  Collection<ArtifactRuntimeDescriptor> descriptors) {
        if (descriptors == null || descriptors.isEmpty()) {
            return List.of();
        }
        List<ArtifactRuntimeBinding> registered = new ArrayList<>();
        for (ArtifactRuntimeDescriptor descriptor : descriptors) {
            ArtifactRuntimeBinding binding = register(source, descriptor);
            if (binding != null && !registered.contains(binding)) {
                registered.add(binding);
            }
        }
        return List.copyOf(registered);
    }

    public synchronized List<ArtifactRuntimeBinding> listBindings() {
        return List.copyOf(bindings);
    }

    public synchronized List<ArtifactRuntimeBinding> findByToolCallId(String toolCallId) {
        if (StringUtils.isBlank(toolCallId)) {
            return List.of();
        }
        return bindings.stream()
                .filter(item -> item.getSource() != null && toolCallId.equals(item.getSource().getToolCallId()))
                .toList();
    }

    /** 仅在材料产物整批登记失败时撤回本轮运行期声明，防止末态误交付。 */
    public synchronized void removeByToolCallId(String toolCallId) {
        if (StringUtils.isNotBlank(toolCallId)) {
            bindings.removeIf(item -> item.getSource() != null
                    && toolCallId.equals(item.getSource().getToolCallId()));
        }
    }

    public synchronized List<ArtifactRuntimeBinding> listVisibleBindings() {
        return bindings.stream().filter(ArtifactRuntimeBinding::isVisible).toList();
    }

    public synchronized List<ArtifactRuntimeBinding> listDeliverableOutputs() {
        return bindings.stream().filter(ArtifactRuntimeBinding::isDeliverableOutput).toList();
    }

    public synchronized ArtifactRuntimeBinding findByArtifactKey(String artifactKey) {
        if (StringUtils.isBlank(artifactKey)) {
            return null;
        }
        return bindings.stream().filter(item -> artifactKey.equals(item.artifactKey())).findFirst().orElse(null);
    }

    /**
     * 同一 Run 内按 artifact 身份去重：artifactId、存储键、文件名+哈希或相对路径+哈希。
     * 不同工具调用重复声明同一输出时复用首个 binding，避免重复账本与重复交付。
     */
    private boolean sameIdentity(ArtifactRuntimeBinding left, ArtifactRuntimeBinding right) {
        if (left == null || right == null || left.getDescriptor() == null || right.getDescriptor() == null) {
            return false;
        }
        ArtifactRuntimeDescriptor first = left.getDescriptor();
        ArtifactRuntimeDescriptor second = right.getDescriptor();
        if (StringUtils.isNotBlank(first.getArtifactId()) && StringUtils.isNotBlank(second.getArtifactId())
                && first.getArtifactId().equals(second.getArtifactId())) {
            return true;
        }
        if (StringUtils.isNotBlank(first.getStorageKey()) && StringUtils.isNotBlank(second.getStorageKey())
                && first.getStorageKey().equals(second.getStorageKey())) {
            return true;
        }
        if (StringUtils.isNotBlank(first.getFileName()) && StringUtils.isNotBlank(first.getFileHash())
                && first.getFileName().equals(second.getFileName())
                && first.getFileHash().equals(second.getFileHash())) {
            return true;
        }
        String firstPath = metadataPath(first);
        String secondPath = metadataPath(second);
        return StringUtils.isNotBlank(firstPath) && StringUtils.isNotBlank(first.getFileHash())
                && firstPath.equals(secondPath) && first.getFileHash().equals(second.getFileHash());
    }

    private String metadataPath(ArtifactRuntimeDescriptor descriptor) {
        if (descriptor.getMetadata() == null) {
            return null;
        }
        Object value = descriptor.getMetadata().get("relativePath");
        if (value == null) {
            value = descriptor.getMetadata().get("workspacePath");
        }
        return value == null ? null : String.valueOf(value);
    }
}
