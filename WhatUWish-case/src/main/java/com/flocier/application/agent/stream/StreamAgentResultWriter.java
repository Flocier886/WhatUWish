package com.flocier.application.agent.stream;

import com.flocier.domain.agent.runtime.stream.AgentResultWriter;
import lombok.RequiredArgsConstructor;

/** 把领域最终结果写入协议无关的会话流。 */
@RequiredArgsConstructor
public class StreamAgentResultWriter implements AgentResultWriter {

    private final AgentSessionStream stream;

    @Override
    public void write(Object object) {
        try {
            stream.send("message", object);
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }
}
