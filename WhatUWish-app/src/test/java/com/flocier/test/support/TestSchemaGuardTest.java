package com.flocier.test.support;

import org.junit.Assert;
import org.junit.Test;

/** {@link TestSchemaGuard} 的纯单测；不启动 Spring、不连接 MySQL。 */
public class TestSchemaGuardTest {

    @Test
    public void shouldExtractDatabaseNameWithPortAndParameters() {
        Assert.assertEquals("whatuwish_verify_20261210", TestSchemaGuard.extractDatabaseName(
                "jdbc:mysql://127.0.0.1:3306/whatuwish_verify_20261210?useSSL=false&serverTimezone=UTC"));
    }

    @Test
    public void shouldExtractDatabaseNameWithoutPort() {
        Assert.assertEquals("whatuwish_test_abc", TestSchemaGuard.extractDatabaseName(
                "jdbc:mysql://db-host/whatuwish_test_abc?useUnicode=true"));
    }

    @Test
    public void shouldExtractDatabaseNameWithoutPortOrParameters() {
        Assert.assertEquals("whatuwish_dev_tmp1", TestSchemaGuard.extractDatabaseName(
                "jdbc:mysql://db-host/whatuwish_dev_tmp1"));
    }

    @Test
    public void shouldAcceptVerifyTmpAndTestSchemas() {
        TestSchemaGuard.assertTemporarySchema("jdbc:mysql://host:3306/whatuwish_verify_20261210?useSSL=false");
        TestSchemaGuard.assertTemporarySchema("jdbc:mysql://host/whatuwish_dev_tmp1");
        TestSchemaGuard.assertTemporarySchema("jdbc:mysql://host:3306/whatuwish_test_abc");
        TestSchemaGuard.assertTemporarySchema("jdbc:mysql://host:3306/ai-agent-station_verify_1");
        TestSchemaGuard.assertTemporarySchema("jdbc:mysql://host:3306/foo_test_bar");
    }

    @Test
    public void shouldMatchTemporarySchemaNamesCaseInsensitively() {
        Assert.assertTrue(TestSchemaGuard.isTemporarySchemaName("WHATUWISH_VERIFY_X"));
        Assert.assertTrue(TestSchemaGuard.isTemporarySchemaName("WhatUWish_Dev_TMP1"));
        Assert.assertTrue(TestSchemaGuard.isTemporarySchemaName("Foo_TEST_Bar"));
    }

    @Test
    public void shouldRejectSharedDevSchema() {
        IllegalStateException error = Assert.assertThrows(IllegalStateException.class,
                () -> TestSchemaGuard.assertTemporarySchema(
                        "jdbc:mysql://127.0.0.1:3306/ai-agent-station?useSSL=false"));
        Assert.assertTrue(error.getMessage().contains(TestSchemaGuard.TEMPORARY_SCHEMA_HINT));
        Assert.assertTrue(error.getMessage().contains("ai-agent-station"));
    }

    @Test
    public void shouldRejectNonTemporarySchema() {
        Assert.assertThrows(IllegalStateException.class,
                () -> TestSchemaGuard.assertTemporarySchema("jdbc:mysql://host:3306/whatuwish_dev"));
        Assert.assertFalse(TestSchemaGuard.isTemporarySchemaName("whatuwish_dev"));
    }

    @Test
    public void shouldRejectEmptyOrBlankUrl() {
        IllegalStateException nullError = Assert.assertThrows(IllegalStateException.class,
                () -> TestSchemaGuard.assertTemporarySchema(null));
        Assert.assertTrue(nullError.getMessage().contains(TestSchemaGuard.TEMPORARY_SCHEMA_HINT));

        IllegalStateException emptyError = Assert.assertThrows(IllegalStateException.class,
                () -> TestSchemaGuard.assertTemporarySchema(""));
        Assert.assertTrue(emptyError.getMessage().contains(TestSchemaGuard.TEMPORARY_SCHEMA_HINT));

        IllegalStateException blankError = Assert.assertThrows(IllegalStateException.class,
                () -> TestSchemaGuard.assertTemporarySchema("   "));
        Assert.assertTrue(blankError.getMessage().contains(TestSchemaGuard.TEMPORARY_SCHEMA_HINT));
    }

    @Test
    public void shouldRejectUnparseableUrl() {
        Assert.assertThrows(IllegalStateException.class,
                () -> TestSchemaGuard.extractDatabaseName("not-a-jdbc-url"));
        Assert.assertThrows(IllegalStateException.class,
                () -> TestSchemaGuard.extractDatabaseName("jdbc:mysql://host:3306"));
        Assert.assertThrows(IllegalStateException.class,
                () -> TestSchemaGuard.extractDatabaseName("jdbc:mysql://host:3306/"));
    }

    @Test
    public void shouldNotLeakCredentialsInRejectionMessage() {
        IllegalStateException error = Assert.assertThrows(IllegalStateException.class,
                () -> TestSchemaGuard.assertTemporarySchema(
                        "jdbc:mysql://user:super-secret@host:3306/ai-agent-station"));
        Assert.assertTrue(error.getMessage().contains(TestSchemaGuard.TEMPORARY_SCHEMA_HINT));
        Assert.assertFalse(error.getMessage().contains("super-secret"));
        Assert.assertFalse(error.getMessage().contains("user:"));
    }
}
