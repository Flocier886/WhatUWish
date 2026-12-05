package com.flocier.test.arch.fixture;

import org.springframework.web.client.RestClient;

/**
 * 仅用于 T-20261204-53 S1「规则能失败」自测的合成违规类。
 *
 * <p>位于 src/test/java，不会进入生产包；生产规则只扫描 com.flocier.domain /
 * com.flocier.application / com.flocier.trigger / com.flocier.infrastructure，
 * 不会命中本包。</p>
 */
public class DomainBoundaryViolationFixture {

    private RestClient restClient;

    public RestClient restClient() {
        return restClient;
    }
}
