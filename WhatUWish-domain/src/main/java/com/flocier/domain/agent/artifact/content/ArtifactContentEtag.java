package com.flocier.domain.agent.artifact.content;

/**
 * 内容交付的强 ETag：优先使用账本 fileHash；缺失时用长度 + 文件名做稳定派生。
 * 只暴露内容身份，绝不包含 storageKey、对象地址或本地路径。
 */
public final class ArtifactContentEtag {
    private static final char[] HEX = "0123456789abcdef".toCharArray();

    private ArtifactContentEtag() {
    }

    public static String strong(String fileHash, long size, String fileName) {
        String basis = fileHash == null || fileHash.isBlank()
                ? String.valueOf(size) + "|" + (fileName == null ? "" : fileName)
                : fileHash.trim();
        return "\"" + sanitize(basis) + "\"";
    }

    private static String sanitize(String value) {
        StringBuilder safe = new StringBuilder(value.length());
        for (int index = 0; index < value.length(); index++) {
            char current = value.charAt(index);
            safe.append(Character.isLetterOrDigit(current) || current == '.' || current == '_' || current == '-'
                    ? current : '-');
        }
        return safe.length() == 0 ? "0" : safe.toString();
    }
}
