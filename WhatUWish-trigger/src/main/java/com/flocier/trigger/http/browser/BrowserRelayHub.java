package com.flocier.trigger.http.browser;

import com.alibaba.fastjson.JSON;
import com.alibaba.fastjson.JSONObject;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import com.flocier.application.agent.browser.BrowserRelayApplicationService;
import com.flocier.domain.agent.browser.model.BrowserCommand;
import com.flocier.domain.agent.browser.model.BrowserCommandResult;
import com.flocier.domain.agent.browser.model.BrowserConnectionStatus;
import com.flocier.domain.agent.browser.model.BrowserRelayConnection;
import com.flocier.domain.agent.browser.model.BrowserRelayInboundMessage;

import java.io.IOException;
import java.time.Duration;
import java.util.Locale;
import java.util.Map;

/**
 * Spring WebSocket 边界：把扩展连接和文本帧交给 Relay 应用服务。
 * 不在这里保存配对凭据或判断命令权限。
 */
@Slf4j
@Component
@ConditionalOnProperty(prefix = "reactor.browser-relay", name = "enabled", havingValue = "true")
public class BrowserRelayHub {

    private static final int MAX_LOG_FRAME_CHARS = 300;

    private final BrowserRelayApplicationService applicationService;
    private final BrowserRelayFrameMapper frameMapper;

    /**
     * 类中有两个构造器，必须显式标注由容器使用的这一个；
     * 否则 Spring 会回落到无参构造并抛 No default constructor found。
     */
    @Autowired
    public BrowserRelayHub(BrowserRelayApplicationService applicationService) {
        this(applicationService, new BrowserRelayFrameMapper());
    }

    BrowserRelayHub(BrowserRelayApplicationService applicationService,
                    BrowserRelayFrameMapper frameMapper) {
        this.applicationService = applicationService;
        this.frameMapper = frameMapper;
    }

    /** 握手确认 owner 后，把 WebSocket 包成领域可用的连接。 */
    public void register(String userId, WebSocketSession session) {
        if (StringUtils.isBlank(userId) || session == null) {
            return;
        }
        applicationService.registerConnection(userId, new WebSocketRelayConnection(userId, session, frameMapper));
    }

    public void unregister(WebSocketSession session) {
        if (session == null) {
            return;
        }
        applicationService.unregisterConnection(userIdOf(session), session.getId());
    }

    /** 把扩展帧解析成心跳、标签页状态或 RPC 结果后交给应用服务；ping 回 pong，log 帧脱敏落日志。 */
    public void onText(WebSocketSession session, String payload) {
        if (session == null) {
            return;
        }
        String userId = userIdOf(session);
        String type = frameType(payload);
        if ("ping".equals(type)) {
            replyPong(session, payload);
        } else if ("log".equals(type)) {
            logExtensionFrame(session, userId, payload);
            return;
        }
        BrowserRelayInboundMessage message = frameMapper.read(userId, session.getId(), payload);
        if (message != null) {
            applicationService.accept(message);
        }
    }

    /** 读取扩展帧 type；非法 JSON 返回 null，不抛异常、不阻断连接。 */
    private static String frameType(String payload) {
        if (StringUtils.isBlank(payload)) {
            return null;
        }
        try {
            JSONObject frame = JSON.parseObject(payload);
            return frame == null ? null : frame.getString("type");
        } catch (RuntimeException ignored) {
            return null;
        }
    }

    /** 心跳应答：同一 WebSocket 会话回文本帧 {"type":"pong","ts":<原 ts 或服务端 ms>}。 */
    private void replyPong(WebSocketSession session, String payload) {
        Object ts = System.currentTimeMillis();
        try {
            JSONObject frame = JSON.parseObject(payload);
            if (frame != null && frame.get("ts") != null) {
                ts = frame.get("ts");
            }
        } catch (RuntimeException ignored) {
            // 非法 ts 时使用服务端时间，不阻断心跳应答。
        }
        JSONObject pong = new JSONObject();
        pong.put("type", "pong");
        pong.put("ts", ts);
        try {
            if (!session.isOpen()) {
                return;
            }
            synchronized (session) {
                session.sendMessage(new TextMessage(pong.toJSONString()));
            }
        } catch (Exception exception) {
            log.warn("browser relay pong send failed userId={} connectionId={} errorType={}",
                    userIdOf(session), session.getId(), exception.getClass().getSimpleName());
        }
    }

    /** 扩展 {type:'log',level,msg,ts} 帧：仅记录脱敏日志，不进入命令结果/心跳语义。 */
    private void logExtensionFrame(WebSocketSession session, String userId, String payload) {
        JSONObject frame;
        try {
            frame = JSON.parseObject(payload);
        } catch (RuntimeException ignored) {
            return;
        }
        if (frame == null) {
            return;
        }
        String level = StringUtils.defaultString(frame.getString("level")).toLowerCase(Locale.ROOT);
        if (!"info".equals(level) && !"warn".equals(level) && !"error".equals(level)) {
            level = "info";
        }
        String message = BrowserRelayFrameMapper.sanitizeLogMessage(frame.getString("msg"), MAX_LOG_FRAME_CHARS);
        if ("error".equals(level)) {
            log.error("browser extension log userId={} connectionId={} level={} msg={}",
                    userId, session.getId(), level, message);
        } else if ("warn".equals(level)) {
            log.warn("browser extension log userId={} connectionId={} level={} msg={}",
                    userId, session.getId(), level, message);
        } else {
            log.info("browser extension log userId={} connectionId={} level={} msg={}",
                    userId, session.getId(), level, message);
        }
    }

    public boolean isOnline(String userId) {
        return applicationService.status(userId).isConnected();
    }

    public BrowserConnectionStatus status(String userId) {
        return applicationService.status(userId);
    }

    /** 兼容旧调用入口；内部 HTTP RPC 目前直接调用应用服务。 */
    public BrowserCommandResult call(String userId,
                                     String action,
                                     Map<String, Object> params,
                                     Duration timeout) {
        return applicationService.execute(BrowserCommand.of(userId, action, params, timeout));
    }

    public void disconnect(String userId) {
        applicationService.disconnect(userId);
    }

    private static String userIdOf(WebSocketSession session) {
        if (session.getAttributes() == null) {
            return null;
        }
        Object value = session.getAttributes().get("userId");
        return value == null ? null : String.valueOf(value);
    }

    private record WebSocketRelayConnection(String userId,
                                            WebSocketSession session,
                                            BrowserRelayFrameMapper frameMapper)
            implements BrowserRelayConnection {

        @Override
        public String id() {
            return session.getId();
        }

        @Override
        public boolean isOpen() {
            return session.isOpen();
        }

        @Override
        public void send(BrowserCommand command) throws IOException {
            // 与 replyPong 共用 session 监视器，避免命令发送与心跳 pong 并发写同一 WebSocketSession。
            synchronized (session) {
                session.sendMessage(new TextMessage(frameMapper.write(command)));
            }
        }

        @Override
        public void terminate() throws IOException {
            session.close();
        }
    }
}
