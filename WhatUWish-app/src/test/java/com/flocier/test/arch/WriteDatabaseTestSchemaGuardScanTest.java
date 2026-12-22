package com.flocier.test.arch;

import org.junit.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * T-20261217-288（backlog 608）：写库测试 source-scan 守卫。
 *
 * <p>规则（可执行、保守，宁可要求守卫也不误伤只读测试）：</p>
 * <ol>
 *   <li>范围：所有 {@code WhatUWish-*}+{@code /src/test/java} 下带 {@code @SpringBootTest} 的测试源文件。</li>
 *   <li>命中数据库风险标记之一即要求守卫：
 *     <ul>
 *       <li>直接 JDBC / MyBatis 入口：{@code DataSource*}、{@code JdbcTemplate}、{@code SqlSessionFactory*}、
 *           {@code MapperScan}、{@code DataSourceTransactionManager}、{@code java.sql.Connection}；</li>
 *       <li>SQL 写语句字面量：{@code INSERT INTO}/{@code REPLACE INTO}/{@code UPDATE ... SET}/
 *           {@code DELETE FROM}/{@code TRUNCATE|ALTER|DROP|CREATE TABLE}；</li>
 *       <li>写库风格调用：{@code .insert(}/{@code .save(}/{@code .update(}/{@code .delete(}/
 *           {@code .batchUpdate(}/{@code .storeRagFile(}（排除 {@code Files/path/temp/collection} 等本地对象接收者）。</li>
 *     </ul>
 *   </li>
 *   <li>可接受的豁免：
 *     <ol>
 *       <li>注册 {@code @ContextConfiguration(initializers = ... TemporarySchemaContextInitializer.class ...)}；</li>
 *       <li>测试内显式 {@code @Before}/{@code @BeforeEach}/{@code @BeforeClass} 调用
 *           {@code TestSchemaGuard.assertTemporarySchema(...)}（第二道防线）；</li>
 *       <li>下方 {@link #READ_ONLY_ALLOWLIST} 显式只读/非 MySQL 例外（逐文件、附理由，禁止整包排除）。</li>
 *     </ol>
 *   </li>
 * </ol>
 *
 * <p>规则分两个视图：注解/类型/方法调用在“去注释且掩掉字符串字面量”的代码上匹配，
 * SQL 写语句在“去注释但保留字符串字面量”的代码上匹配；因此注释和字符串中提及
 * {@code @SpringBootTest}/{@code JdbcTemplate} 不会误报（包括本扫描测试自身）。</p>
 *
 * <p>本测试只读源码，不连接数据库、不修改任何配置。</p>
 */
public class WriteDatabaseTestSchemaGuardScanTest {

    private static final Pattern SPRING_BOOT_TEST = Pattern.compile("@SpringBootTest\\b");

    /** @ContextConfiguration 的 initializers 属性中包含 TemporarySchemaContextInitializer.class。 */
    private static final Pattern GUARD_REGISTRATION = Pattern.compile(
            "(?s)@ContextConfiguration\\s*\\([^)]*initializers\\s*=[^)]*TemporarySchemaContextInitializer\\.class");

    private static final Pattern BEFORE_METHOD = Pattern.compile("@Before(?:Each|Class)?\\b");

    private static final String GUARD_CALL = "TestSchemaGuard.assertTemporarySchema(";

    private static final Pattern JDBC_ACCESS = Pattern.compile(
            "\\b(?:DataSource\\w*|JdbcTemplate|SqlSessionFactory\\w*|MapperScan|DataSourceTransactionManager)\\b"
                    + "|\\bjava\\s*\\.\\s*sql\\s*\\.\\s*Connection\\b");

    private static final Pattern SQL_WRITE = Pattern.compile(
            "(?is)\\b(?:INSERT\\s+INTO|REPLACE\\s+INTO|UPDATE\\s+[A-Za-z0-9_`\"]+\\s+SET|DELETE\\s+FROM"
                    + "|TRUNCATE\\s+TABLE|ALTER\\s+TABLE|DROP\\s+TABLE|CREATE\\s+TABLE)\\b");

    private static final Pattern WRITE_CALL = Pattern.compile(
            "\\b([A-Za-z_][A-Za-z0-9_]*)\\s*\\.\\s*(insert|save|update|delete|batchUpdate|storeRagFile)\\s*\\(");

    /** 本地文件/内存集合等非数据库接收者，避免把临时文件删除、集合更新误报为写库。 */
    private static final Set<String> NON_DATABASE_RECEIVERS = Set.of(
            "files", "file", "path", "paths", "directory", "dir", "temp", "resource", "resources",
            "builder", "list", "map", "set", "collection", "stream", "iterator", "context", "session",
            "options", "settings", "config", "properties", "string", "text", "matcher", "entry", "item");

    /**
     * 显式只读/非 MySQL 白名单（相对仓库根路径 -> 理由）。
     * 仅接受“绝不可能写共享 MySQL”的既有测试；新增例外必须写理由并单独评审。
     */
    private static final Map<String, String> READ_ONLY_ALLOWLIST = Map.of(
            "WhatUWish-app/src/test/java/com/flocier/test/domain/PgVectorToEsSyncTest.java",
            "仅通过 pgVectorJdbcTemplate.query 只读查询 PostgreSQL pgvector，再写外部 ES；不写 MySQL（T-20261210-71 inventory §3）",
            "WhatUWish-app/src/test/java/com/flocier/test/domain/rag/eval/RagEvaluationFixtureImportTest.java",
            "仅调用 IRagService.storeRagFile 导入向量库评测 fixture（ES/PG），T-20261210-71 inventory §3 确认不写 MySQL");

    @Test
    public void writeDatabaseTestsMustRegisterTemporarySchemaInitializer() throws IOException {
        Path repoRoot = resolveRepoRoot();
        ScanResult result = scanRepository(repoRoot);

        System.out.println("[T-288-SCAN] repoRoot=" + repoRoot
                + " testFiles=" + result.testFiles
                + " springBootTestFiles=" + result.springBootTestFiles
                + " guardedFiles=" + result.guardedFiles
                + " beforeGuardedFiles=" + result.beforeGuardedFiles
                + " readOnlyAllowlisted=" + result.allowlistedFiles);
        System.out.println("[T-288-SCAN] readOnlyAllowlist=" + READ_ONLY_ALLOWLIST.keySet());

        assertTrue("应扫描到 @SpringBootTest 测试，实际=" + result.springBootTestFiles,
                result.springBootTestFiles > 0);
        assertTrue("应存在带 @ContextConfiguration 守卫的既有测试，实际=" + result.guardedFiles,
                result.guardedFiles > 0);

        if (!result.violations.isEmpty()) {
            fail("以下 @SpringBootTest 测试直接使用 DataSource/JdbcTemplate 或写库操作，但未注册 "
                    + "TemporarySchemaContextInitializer、未声明 @Before TestSchemaGuard 守卫、也不在只读白名单：\n"
                    + String.join("\n", result.violations));
        }
        if (!result.missingAllowlistFiles.isEmpty()) {
            fail("只读白名单文件不存在，请清理：" + result.missingAllowlistFiles);
        }
        if (!result.unusedAllowlistEntries.isEmpty()) {
            fail("只读白名单条目已不再命中数据库风险标记，请删除过期例外："
                    + result.unusedAllowlistEntries);
        }
    }

    @Test
    public void scanRuleFlagsRiskyTestsAndRespectsGuardsAndReadOnlyExceptions() {
        String riskyJdbc = "@SpringBootTest\nclass A { JdbcTemplate jdbc; void t() { jdbc.update(\"DELETE FROM x\"); } }";
        String riskyWriteCall = "@SpringBootTest\nclass B { void t() { repository.insert(entity); } }";
        String riskySql = "@SpringBootTest\nclass C { void t() { String sql = \"UPDATE run_ledger SET status = ?\"; } }";
        assertHasViolation("JdbcTemplate 写库", evaluate("A.java", riskyJdbc, Map.of()));
        assertHasViolation("repository.insert 写库", evaluate("B.java", riskyWriteCall, Map.of()));
        assertHasViolation("SQL 写语句字面量", evaluate("C.java", riskySql, Map.of()));

        String guardedByInitializer = "@SpringBootTest\n"
                + "@ContextConfiguration(initializers = TemporarySchemaContextInitializer.class)\n"
                + "class D { JdbcTemplate jdbc; void t() { jdbc.update(\"DELETE FROM x\"); } }";
        assertNoViolation("已注册 initializer", evaluate("D.java", guardedByInitializer, Map.of()));

        String guardedByBefore = "@SpringBootTest\nclass E { JdbcTemplate jdbc;\n"
                + "  @Before void guard() { TestSchemaGuard.assertTemporarySchema(env.getProperty(\"url\")); }\n"
                + "  void t() { jdbc.update(\"DELETE FROM x\"); } }";
        assertNoViolation("@Before 守卫", evaluate("E.java", guardedByBefore, Map.of()));

        String readOnlyDocumented = String.join("\n",
                READ_ONLY_ALLOWLIST.keySet());
        assertTrue("白名单应有两个显式只读例外", readOnlyDocumented.lines().count() == 2);
        Map<String, String> syntheticAllowlist = Map.of("ReadOnly.java", "只读 PostgreSQL 测试");
        assertNoViolation("只读白名单", evaluate("ReadOnly.java",
                "@SpringBootTest class R { JdbcTemplate jdbc; void t() { jdbc.query(\"SELECT 1\", rs -> 1); } }",
                syntheticAllowlist));

        String noDb = "@SpringBootTest class F { @Test void t() { log.info(\"no db\"); } }";
        assertNoViolation("无写库标记", evaluate("F.java", noDb, Map.of()));

        String notSpringBoot = "class G { JdbcTemplate jdbc; void t() { jdbc.update(\"DELETE FROM x\"); } }";
        assertNoViolation("非 @SpringBootTest", evaluate("G.java", notSpringBoot, Map.of()));

        String commentedOnly = "// @SpringBootTest JdbcTemplate jdbc; repository.insert(x);\n"
                + "class H { /* DataSource INSERT INTO x */ }";
        assertNoViolation("注释中的标记", evaluate("H.java", commentedOnly, Map.of()));

        String localDelete = "@SpringBootTest class I { void t() throws Exception { Files.delete(tempFile); } }";
        assertNoViolation("Files.delete 非写库", evaluate("I.java", localDelete, Map.of()));

        String stringMention = "@SpringBootTest class J { String text = \"JdbcTemplate is not used here\"; }";
        assertNoViolation("字符串中的 JdbcTemplate 不应误报",
                evaluate("J.java", stringMention, Map.of()));

        String annotationMentionInString = "class K { String doc = \"@SpringBootTest JdbcTemplate repository.insert(x)\"; }";
        assertNoViolation("字符串中的注解/调用标记不应误报",
                evaluate("K.java", annotationMentionInString, Map.of()));
    }

    private static void assertHasViolation(String label, List<String> violations) {
        assertTrue(label + " 应被规则命中，实际无违规", !violations.isEmpty());
    }

    private static void assertNoViolation(String label, List<String> violations) {
        assertTrue(label + " 不应被规则命中，实际=" + violations, violations.isEmpty());
    }

    private static ScanResult scanRepository(Path repoRoot) throws IOException {
        ScanResult result = new ScanResult();
        List<Path> testRoots = new ArrayList<>();
        try (Stream<Path> modules = Files.list(repoRoot)) {
            modules.filter(Files::isDirectory)
                    .filter(path -> path.getFileName().toString().startsWith("WhatUWish-"))
                    .sorted()
                    .forEach(module -> {
                        Path testJava = module.resolve("src/test/java");
                        if (Files.isDirectory(testJava)) {
                            testRoots.add(testJava);
                        }
                    });
        }
        for (Path testRoot : testRoots) {
            try (Stream<Path> files = Files.walk(testRoot)) {
                List<Path> javaFiles = files.filter(path -> path.toString().endsWith(".java"))
                        .filter(Files::isRegularFile)
                        .sorted()
                        .toList();
                for (Path file : javaFiles) {
                    result.testFiles++;
                    String relativePath = repoRoot.relativize(file).toString().replace('\\', '/');
                    String source = Files.readString(file, StandardCharsets.UTF_8);
                    String codeWithStrings = stripComments(source);
                    String codeOnly = maskStringLiterals(codeWithStrings);
                    if (!SPRING_BOOT_TEST.matcher(codeOnly).find()) {
                        continue;
                    }
                    result.springBootTestFiles++;
                    boolean registered = GUARD_REGISTRATION.matcher(codeOnly).find();
                    boolean beforeGuard = hasBeforeGuard(codeOnly);
                    if (registered) {
                        result.guardedFiles++;
                        continue;
                    }
                    if (beforeGuard) {
                        result.beforeGuardedFiles++;
                        continue;
                    }
                    List<String> riskReasons = riskReasons(codeOnly, codeWithStrings);
                    if (riskReasons.isEmpty()) {
                        continue;
                    }
                    String whitelistReason = READ_ONLY_ALLOWLIST.get(relativePath);
                    if (whitelistReason != null) {
                        result.allowlistedFiles.add(relativePath + "（" + whitelistReason + "）");
                    } else {
                        result.violations.add(relativePath + " -> " + String.join(", ", riskReasons));
                    }
                }
            }
        }
        for (String allowlistedPath : READ_ONLY_ALLOWLIST.keySet()) {
            if (!Files.isRegularFile(repoRoot.resolve(allowlistedPath))) {
                result.missingAllowlistFiles.add(allowlistedPath);
            } else if (result.allowlistedFiles.stream().noneMatch(item -> item.startsWith(allowlistedPath + "（"))) {
                result.unusedAllowlistEntries.add(allowlistedPath);
            }
        }
        return result;
    }

    /** 对单个源文件应用同一规则；白名单由调用方传入（生产扫描传 READ_ONLY_ALLOWLIST，自测传空/合成表）。 */
    private static List<String> evaluate(String relativePath, String rawSource, Map<String, String> allowlist) {
        String codeWithStrings = stripComments(rawSource);
        String codeOnly = maskStringLiterals(codeWithStrings);
        if (!SPRING_BOOT_TEST.matcher(codeOnly).find()) {
            return List.of();
        }
        if (GUARD_REGISTRATION.matcher(codeOnly).find() || hasBeforeGuard(codeOnly)) {
            return List.of();
        }
        List<String> reasons = riskReasons(codeOnly, codeWithStrings);
        if (reasons.isEmpty()) {
            return List.of();
        }
        if (allowlist.containsKey(relativePath)) {
            return List.of();
        }
        return List.of(relativePath + " -> " + String.join(", ", reasons));
    }

    private static boolean hasBeforeGuard(String codeOnly) {
        return BEFORE_METHOD.matcher(codeOnly).find() && codeOnly.contains(GUARD_CALL);
    }

    private static List<String> riskReasons(String codeOnly, String codeWithStrings) {
        List<String> reasons = new ArrayList<>();
        if (JDBC_ACCESS.matcher(codeOnly).find()) {
            reasons.add("直接 JDBC/MyBatis 访问");
        }
        if (SQL_WRITE.matcher(codeWithStrings).find()) {
            reasons.add("SQL 写语句");
        }
        Matcher writeCall = WRITE_CALL.matcher(codeOnly);
        while (writeCall.find()) {
            String receiver = writeCall.group(1).toLowerCase(Locale.ROOT);
            if (!NON_DATABASE_RECEIVERS.contains(receiver)) {
                reasons.add("写库风格调用 ." + writeCall.group(2) + "()（接收者=" + writeCall.group(1) + "）");
                break;
            }
        }
        return reasons;
    }

    /** 把已去注释代码中的字符/文本字符串内容替换成空字面量，用于注解、类型和方法调用匹配。 */
    private static String maskStringLiterals(String code) {
        StringBuilder out = new StringBuilder(code.length());
        int index = 0;
        int length = code.length();
        while (index < length) {
            char current = code.charAt(index);
            if (current == '"') {
                if (index + 2 < length && code.charAt(index + 1) == '"' && code.charAt(index + 2) == '"') {
                    int end = code.indexOf("\"\"\"", index + 3);
                    index = end < 0 ? length : end + 3;
                } else {
                    int next = index + 1;
                    while (next < length) {
                        char ch = code.charAt(next);
                        if (ch == '\\' && next + 1 < length) {
                            next += 2;
                            continue;
                        }
                        if (ch == '"') {
                            next++;
                            break;
                        }
                        next++;
                    }
                    index = next;
                }
                out.append("\"\"");
            } else if (current == '\'') {
                int next = index + 1;
                while (next < length) {
                    char ch = code.charAt(next);
                    if (ch == '\\' && next + 1 < length) {
                        next += 2;
                        continue;
                    }
                    if (ch == '\'') {
                        next++;
                        break;
                    }
                    next++;
                }
                index = next;
                out.append("''");
            } else {
                out.append(current);
                index++;
            }
        }
        return out.toString();
    }

    /** 去掉注释但保留字符串字面量（SQL 写语句在字符串中仍要识别）；避免注释里的示例触发误报。 */
    private static String stripComments(String source) {
        StringBuilder out = new StringBuilder(source.length());
        int index = 0;
        int length = source.length();
        while (index < length) {
            char current = source.charAt(index);
            if (current == '"') {
                if (index + 2 < length && source.charAt(index + 1) == '"' && source.charAt(index + 2) == '"') {
                    int end = source.indexOf("\"\"\"", index + 3);
                    int stop = end < 0 ? length : end + 3;
                    out.append(source, index, stop);
                    index = stop;
                } else {
                    int next = index + 1;
                    while (next < length) {
                        char ch = source.charAt(next);
                        if (ch == '\\' && next + 1 < length) {
                            next += 2;
                            continue;
                        }
                        if (ch == '"') {
                            next++;
                            break;
                        }
                        next++;
                    }
                    out.append(source, index, next);
                    index = next;
                }
            } else if (current == '\'') {
                int next = index + 1;
                while (next < length) {
                    char ch = source.charAt(next);
                    if (ch == '\\' && next + 1 < length) {
                        next += 2;
                        continue;
                    }
                    if (ch == '\'') {
                        next++;
                        break;
                    }
                    next++;
                }
                out.append(source, index, next);
                index = next;
            } else if (current == '/' && index + 1 < length && source.charAt(index + 1) == '/') {
                index += 2;
                while (index < length && source.charAt(index) != '\n' && source.charAt(index) != '\r') {
                    index++;
                }
            } else if (current == '/' && index + 1 < length && source.charAt(index + 1) == '*') {
                index += 2;
                while (index + 1 < length
                        && !(source.charAt(index) == '*' && source.charAt(index + 1) == '/')) {
                    index++;
                }
                index = Math.min(length, index + 2);
            } else {
                out.append(current);
                index++;
            }
        }
        return out.toString();
    }

    private static Path resolveRepoRoot() {
        String override = System.getProperty("t288.repoRoot");
        if (override != null && !override.isBlank()) {
            return Path.of(override).toAbsolutePath().normalize();
        }
        Path current = Path.of(System.getProperty("user.dir")).toAbsolutePath().normalize();
        for (Path candidate = current; candidate != null; candidate = candidate.getParent()) {
            if (Files.isDirectory(candidate.resolve("WhatUWish-app/src/test/java"))) {
                return candidate;
            }
        }
        throw new IllegalStateException("无法定位仓库根目录（user.dir=" + current
                + "），可通过 -Dt288.repoRoot=<repo> 指定");
    }

    private static final class ScanResult {
        int testFiles;
        int springBootTestFiles;
        int guardedFiles;
        int beforeGuardedFiles;
        final List<String> allowlistedFiles = new ArrayList<>();
        final List<String> violations = new ArrayList<>();
        final List<String> missingAllowlistFiles = new ArrayList<>();
        final List<String> unusedAllowlistEntries = new ArrayList<>();
    }
}
