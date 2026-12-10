package com.flocier.test.support;

import java.util.regex.Pattern;

/**
 * 会写 MySQL 的测试在创建任何数据前必须调用本守卫，确认目标 schema 是临时 schema。
 *
 * <p>背景：2026-12-10 有测试在默认 {@code dev} profile 下误写共享 schema
 * {@code ai-agent-station}。守卫只做纯字符串判断，不连接数据库；真实连接由
 * {@code SPRING_DATASOURCE_MYSQL_URL} 决定。</p>
 */
public final class TestSchemaGuard {

    /** 统一拒绝文案；异常消息必须包含该句，且不得包含密码。 */
    public static final String TEMPORARY_SCHEMA_HINT =
            "拒绝写入共享 schema，请设置 SPRING_DATASOURCE_MYSQL_URL 指向临时 schema";

    private static final String MYSQL_URL_PREFIX = "jdbc:mysql://";

    /** 允许的临时 schema：{@code *_verify_*}、{@code whatuwish_*_tmp*}、{@code *_test_*}（大小写不敏感）。 */
    private static final Pattern TEMPORARY_SCHEMA_PATTERN = Pattern.compile(
            "^(?:.*_verify_.*|whatuwish_.*_tmp.*|.*_test_.*)$", Pattern.CASE_INSENSITIVE);

    private TestSchemaGuard() {
    }

    /**
     * 断言 JDBC URL 指向允许的临时 schema。
     *
     * @throws IllegalStateException URL 为空、无法解析或数据库名不是临时 schema
     */
    public static void assertTemporarySchema(String jdbcUrl) {
        String databaseName = extractDatabaseName(jdbcUrl);
        if (!isTemporarySchemaName(databaseName)) {
            throw new IllegalStateException(TEMPORARY_SCHEMA_HINT
                    + "（当前数据库: " + databaseName + "）");
        }
    }

    /**
     * 从 MySQL JDBC URL 解析数据库名，支持带端口、无端口、带查询参数的形式。
     *
     * @throws IllegalStateException URL 为空、不是 MySQL JDBC URL 或缺少数据库名
     */
    public static String extractDatabaseName(String jdbcUrl) {
        if (jdbcUrl == null || jdbcUrl.trim().isEmpty()) {
            throw new IllegalStateException(TEMPORARY_SCHEMA_HINT + "（JDBC URL 为空）");
        }

        String url = jdbcUrl.trim();
        if (!url.regionMatches(true, 0, MYSQL_URL_PREFIX, 0, MYSQL_URL_PREFIX.length())) {
            throw new IllegalStateException(TEMPORARY_SCHEMA_HINT + "（不是 MySQL JDBC URL）");
        }

        String remainder = url.substring(MYSQL_URL_PREFIX.length());
        int queryIndex = remainder.indexOf('?');
        if (queryIndex >= 0) {
            remainder = remainder.substring(0, queryIndex);
        }

        int pathIndex = remainder.indexOf('/');
        if (pathIndex < 0 || pathIndex == remainder.length() - 1) {
            throw new IllegalStateException(TEMPORARY_SCHEMA_HINT + "（JDBC URL 缺少数据库名）");
        }

        String databaseName = remainder.substring(pathIndex + 1);
        int extraPathIndex = databaseName.indexOf('/');
        if (extraPathIndex >= 0) {
            databaseName = databaseName.substring(0, extraPathIndex);
        }
        if (databaseName.isEmpty()) {
            throw new IllegalStateException(TEMPORARY_SCHEMA_HINT + "（JDBC URL 缺少数据库名）");
        }
        return databaseName;
    }

    /** 数据库名是否匹配允许的临时 schema 命名。 */
    public static boolean isTemporarySchemaName(String databaseName) {
        return databaseName != null && TEMPORARY_SCHEMA_PATTERN.matcher(databaseName).matches();
    }
}
