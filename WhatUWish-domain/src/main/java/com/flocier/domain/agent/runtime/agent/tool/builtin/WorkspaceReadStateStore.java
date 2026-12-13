package com.flocier.domain.agent.runtime.agent.tool.builtin;

import com.flocier.domain.agent.runtime.agent.AgentContext;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/** 本轮读取范围和内容哈希，用于重复读取去重及安全编辑。 */
final class WorkspaceReadStateStore {
    private static final String PREFIX = AgentContext.WORKSPACE_READ_STATE_PREFIX;

    /** 写入或编辑后刷新文件哈希；0/0 表示没有可复用的读取范围。 */
    void mark(AgentContext context, Path path) throws IOException {
        mark(context, path, 0, 0);
    }

    /** 保存本轮 workspace_read 的文件版本、读取范围与正文代际。 */
    void mark(AgentContext context, Path path, int startLine, int lineCount) throws IOException {
        context.setAttribute(PREFIX + path,
                new ReadState(hash(path), startLine, lineCount, context.workspaceReadContentEpoch()));
    }

    /**
     * 同一范围且字节未变、正文仍属于当前代际时，可让 Agent 复用上次观察。
     *
     * <p>压缩替换上下文会递增正文代际，使旧范围的 unchanged 失效；同一代际内仍照常去重。</p>
     */
    boolean unchanged(AgentContext context, Path path, int startLine, int lineCount) throws IOException {
        ReadState seen = context.getAttribute(PREFIX + path);
        return seen != null && seen.startLine() == startLine && seen.lineCount() == lineCount
                && seen.contentEpoch() == context.workspaceReadContentEpoch()
                && seen.hash().equals(hash(path));
    }

    /** 上下文压缩替换后清理全部读状态（含 hash 校验）；常规压缩请改用失效正文去重。 */
    void clear(AgentContext context) {
        context.clearWorkspaceReadState();
    }

    /** 编辑前校验已读且文件未变化，避免基于过期观察覆盖更新。 */
    void requireCurrent(AgentContext context, Path path) throws IOException {
        ReadState seen = context.getAttribute(PREFIX + path);
        if (seen == null) throw new IllegalArgumentException("编辑前请先用 workspace_read 读取该文件");
        if (!seen.hash().equals(hash(path))) throw new IllegalArgumentException("文件自上次读取后已变化，请重新用 workspace_read 读取");
    }

    private String hash(Path path) throws IOException {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (var input = new DigestInputStream(Files.newInputStream(path), digest)) {
                input.transferTo(java.io.OutputStream.nullOutputStream());
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (NoSuchAlgorithmException failure) {
            throw new IllegalStateException("SHA-256 unavailable", failure);
        }
    }

    private record ReadState(String hash, int startLine, int lineCount, int contentEpoch) { }
}
