package com.flocier.config;

import com.flocier.types.auth.config.AuthProperties;
import org.junit.Assert;
import org.junit.Test;

public class AuthPropertiesTest {

    private static final String VALID_SECRET = "0123456789abcdef0123456789abcdef";

    @Test
    public void shouldFailFastWhenSecretMissing() {
        AuthProperties properties = new AuthProperties();
        properties.getJwt().setSecret("");

        IllegalStateException error = Assert.assertThrows(IllegalStateException.class, properties::afterPropertiesSet);
        Assert.assertTrue(error.getMessage().contains("auth.jwt.secret"));
    }

    @Test
    public void shouldFailFastWhenSecretTooShort() {
        AuthProperties properties = new AuthProperties();
        properties.getJwt().setSecret("short-secret");

        IllegalStateException error = Assert.assertThrows(IllegalStateException.class, properties::afterPropertiesSet);
        Assert.assertTrue(error.getMessage().contains("长度不足"));
    }

    @Test
    public void shouldAcceptValidConfigurationAndExposeDefaults() {
        AuthProperties properties = new AuthProperties();
        properties.getJwt().setSecret(VALID_SECRET);

        properties.afterPropertiesSet();

        Assert.assertEquals("WhatUWish", properties.getJwt().getIssuer());
        Assert.assertEquals(900, properties.getJwt().getAccessTokenTtlSeconds());
        Assert.assertEquals(30, properties.getRefresh().getSlidingDays());
        Assert.assertEquals(365, properties.getRefresh().getAbsoluteDays());
        Assert.assertEquals("whatuwish_refresh_token", properties.getRefreshCookie().getName());
        Assert.assertEquals("/api/auth", properties.getRefreshCookie().getPath());
        Assert.assertTrue(properties.getRegistration().isEnabled());
        // 生产开放注册必须显式声明；默认值必须为 false。
        Assert.assertFalse(properties.getRegistration().isAllowInProd());
        Assert.assertEquals("", properties.getBootstrap().getAdminLoginName());
        // 密钥不进入 toString（属性类未生成 toString），避免误打日志。
        Assert.assertFalse(properties.toString().contains(VALID_SECRET));
    }

    @Test
    public void shouldRejectBootstrapHalfConfiguration() {
        AuthProperties properties = new AuthProperties();
        properties.getJwt().setSecret(VALID_SECRET);
        properties.getBootstrap().setAdminLoginName("admin");

        IllegalStateException error = Assert.assertThrows(IllegalStateException.class, properties::afterPropertiesSet);
        Assert.assertTrue(error.getMessage().contains("auth.bootstrap"));
    }

    @Test
    public void shouldRejectAbsoluteLifetimeBelowSlidingLifetime() {
        AuthProperties properties = new AuthProperties();
        properties.getJwt().setSecret(VALID_SECRET);
        properties.getRefresh().setSlidingDays(30);
        properties.getRefresh().setAbsoluteDays(7);

        IllegalStateException error = Assert.assertThrows(IllegalStateException.class, properties::afterPropertiesSet);
        Assert.assertTrue(error.getMessage().contains("absolute-days"));
    }
}
