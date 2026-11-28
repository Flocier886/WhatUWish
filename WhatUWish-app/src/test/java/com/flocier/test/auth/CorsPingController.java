package com.flocier.test.auth;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** CORS 配置测试用的最小控制器。 */
@RestController
public class CorsPingController {

    @GetMapping("/api/v1/ping")
    public String ping() {
        return "pong";
    }
}
