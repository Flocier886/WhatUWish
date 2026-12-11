package com.flocier.test.arch;

import com.tngtech.archunit.base.DescribedPredicate;
import com.tngtech.archunit.core.domain.JavaClass;
import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.lang.ArchRule;
import org.junit.Test;

import java.util.Collections;
import java.util.Set;

import static com.tngtech.archunit.base.DescribedPredicate.not;
import static com.tngtech.archunit.core.domain.JavaClass.Predicates.resideInAPackage;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

/**
 * T-20261204-53 S1：模块边界可执行门禁。
 *
 * <p>模块 Java 包名映射：WhatUWish-case 模块使用 {@code com.flocier.application..}。
 * 存量违规只允许按类显式 allowlist，禁止整包排除。</p>
 */
public class ArchitectureBoundaryTest {

    private static final String DOMAIN = "com.flocier.domain";
    private static final String CASE = "com.flocier.application";
    private static final String TRIGGER = "com.flocier.trigger";
    private static final String INFRASTRUCTURE = "com.flocier.infrastructure";

    /**
     * 存量违规：domain 依赖 Web/JDBC/MyBatis/infrastructure。
     * 逐类 allowlist；债务清单与 owner/下一动作见 handoff S1 节。
     */
    private static final Set<String> DOMAIN_ALLOWLIST = Set.of();

    /** T-20261211-121：domain 不得直接依赖 Spring Web 客户端。 */
    private static final String SPRING_WEB_CLIENT = "org.springframework.web.client";

    /** T-20261211-124：domain 不得直接依赖 Spring Web 上传类型。 */
    private static final String SPRING_WEB_MULTIPART = "org.springframework.web.multipart";

    /** 存量违规：case 依赖 trigger/infrastructure。当前为空。 */
    private static final Set<String> CASE_ALLOWLIST = Collections.emptySet();

    /**
     * 存量违规：trigger 直接依赖 domain 内部实现或 infrastructure。
     * 逐类 allowlist；债务清单与 owner/下一动作见 handoff S1 节。
     */
    private static final Set<String> TRIGGER_ALLOWLIST = Set.of(
            // S2 / W2：经 case 应用服务/API 端口转发后删除
            "com.flocier.trigger.http.ArtifactContentController",
            "com.flocier.trigger.http.ImageGenerationWorkbenchController",
            "com.flocier.trigger.http.RuntimeEventController",
            // T-20261211-121：RuntimeEventController 的嵌套请求体同样引用 domain userinput 类型；
            // 随上方 RuntimeEventController 一并处置，不扩大为整包排除。
            "com.flocier.trigger.http.RuntimeEventController$UserInputAnswerRequest",
            "com.flocier.trigger.http.GenUiExportController",
            "com.flocier.trigger.http.admin.LedgerFactAdminController",
            "com.flocier.trigger.http.browser.AgentBrowserController",
            // S2 / W2：admin 持久化移入 case/infrastructure 边界后删除
            "com.flocier.trigger.http.admin.AiClientToolMcpAdminController",
            // S4 / W2：RAG 边界上移时一并处理
            "com.flocier.trigger.http.admin.AiClientRagOrderAdminController",
            // S3 / W2：执行器拆分时同步迁移 metrics 门面
            "com.flocier.trigger.http.admin.ReActToolMetricsAdminController"
    );

    private static final JavaClasses MAIN_CLASSES = new ClassFileImporter()
            .withImportOption(ImportOption.Predefined.DO_NOT_INCLUDE_TESTS)
            .importPackages("com.flocier.domain", "com.flocier.application",
                    "com.flocier.trigger", "com.flocier.infrastructure");

    @Test
    public void domainMustNotDependOnWebJdbcMyBatisOrInfrastructure() {
        domainBoundaryRule(DOMAIN, DOMAIN_ALLOWLIST).check(MAIN_CLASSES);
    }

    @Test
    public void domainMustNotDependOnSpringWebClient() {
        springWebClientBoundaryRule(DOMAIN).check(MAIN_CLASSES);
    }

    @Test
    public void domainMustNotDependOnSpringWebMultipart() {
        springWebMultipartBoundaryRule(DOMAIN).check(MAIN_CLASSES);
    }

    @Test
    public void caseMustNotDependOnTriggerOrInfrastructure() {
        noClasses().that().resideInAPackage(CASE + "..")
                .and(notAllowlisted(CASE_ALLOWLIST))
                .should().dependOnClassesThat().resideInAnyPackage(TRIGGER + "..", INFRASTRUCTURE + "..")
                .check(MAIN_CLASSES);
    }

    @Test
    public void triggerMustNotDependOnDomainImplementationOrInfrastructure() {
        DescribedPredicate<JavaClass> domainContract = resideInAPackage(DOMAIN + "..model..")
                .or(resideInAPackage(DOMAIN + "..event.."))
                .or(resideInAPackage(DOMAIN + "..view.."));
        DescribedPredicate<JavaClass> forbiddenTarget = resideInAPackage(INFRASTRUCTURE + "..")
                .or(resideInAPackage(DOMAIN + "..").and(not(domainContract)));

        noClasses().that().resideInAPackage(TRIGGER + "..")
                .and(notAllowlisted(TRIGGER_ALLOWLIST))
                .should().dependOnClassesThat(forbiddenTarget)
                .check(MAIN_CLASSES);
    }

    /**
     * 规则可失败自测：同一规则构造器对测试 fixture 包生效时必须红。
     * fixture 只在 src/test/java，不会进入生产包。
     */
    @Test
    public void ruleCanFailOnSyntheticViolation() {
        JavaClasses fixture = new ClassFileImporter()
                .importPackages("com.flocier.test.arch.fixture");
        assertRuleFails(domainBoundaryRule("com.flocier.test.arch.fixture", Collections.emptySet()), fixture);
    }

    @Test
    public void springWebClientRuleCanFailOnSyntheticViolation() {
        JavaClasses fixture = new ClassFileImporter()
                .importPackages("com.flocier.test.arch.fixture");
        assertRuleFails(springWebClientBoundaryRule("com.flocier.test.arch.fixture"), fixture);
    }

    @Test
    public void springWebMultipartRuleCanFailOnSyntheticViolation() {
        JavaClasses fixture = new ClassFileImporter()
                .importPackages("com.flocier.test.arch.fixture");
        assertRuleFails(springWebMultipartBoundaryRule("com.flocier.test.arch.fixture"), fixture);
    }

    private static ArchRule springWebClientBoundaryRule(String packageRoot) {
        return noClasses().that().resideInAPackage(packageRoot + "..")
                .should().dependOnClassesThat().resideInAPackage(SPRING_WEB_CLIENT + "..");
    }

    private static ArchRule springWebMultipartBoundaryRule(String packageRoot) {
        return noClasses().that().resideInAPackage(packageRoot + "..")
                .should().dependOnClassesThat().resideInAPackage(SPRING_WEB_MULTIPART + "..");
    }

    private static ArchRule domainBoundaryRule(String packageRoot, Set<String> allowlist) {
        return noClasses().that().resideInAPackage(packageRoot + "..")
                .and(notAllowlisted(allowlist))
                .should().dependOnClassesThat().resideInAnyPackage(
                        "org.springframework.web..",
                        "org.springframework.jdbc..",
                        "org.apache.ibatis..",
                        INFRASTRUCTURE + "..");
    }

    private static DescribedPredicate<JavaClass> notAllowlisted(Set<String> classNames) {
        return new DescribedPredicate<JavaClass>("not in T-20261204-53 S1 debt allowlist") {
            @Override
            public boolean test(JavaClass javaClass) {
                return !classNames.contains(javaClass.getName());
            }
        };
    }

    private static void assertRuleFails(ArchRule rule, JavaClasses classes) {
        try {
            rule.check(classes);
            fail("规则未按预期失败：" + rule.getDescription());
        } catch (AssertionError expected) {
            assertTrue("失败信息应列出违规依赖", expected.getMessage().contains("was violated"));
        }
    }
}
