package com.flocier.infrastructure.dao;

import com.flocier.domain.agent.runtime.memory.model.WorkingMemoryMessage;
import com.flocier.domain.agent.runtime.memory.model.WorkingMemorySearchMessage;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Mapper;

import java.util.List;
import java.util.Map;

/** 工作记忆消息表的 MyBatis 访问入口。 */
@Mapper
public interface IWorkingMemoryMessageDao {
    /** 按所属轮次和消息顺序恢复原生模型消息。 */
    List<WorkingMemoryMessage> selectByTurnIds(@Param("turnIds") List<Long> turnIds);
    WorkingMemoryMessage selectByTurnAndSeq(@Param("turnId") long turnId, @Param("seqNo") int seqNo);
    void insert(WorkingMemoryMessage message);

    /** 包含 INVALID 历史的主工作记忆检索；userId 非空时在查询内按会话归属过滤。 */
    List<WorkingMemorySearchMessage> searchFullText(@Param("sessionId") String sessionId,
                                                     @Param("query") String query,
                                                     @Param("roles") List<String> roles,
                                                     @Param("limit") int limit,
                                                     @Param("userId") String userId,
                                                     @Param("includeLegacy") boolean includeLegacy);
    List<WorkingMemorySearchMessage> scanHistory(@Param("sessionId") String sessionId,
                                                  @Param("query") String query,
                                                  @Param("roles") List<String> roles,
                                                  @Param("limit") int limit,
                                                  @Param("userId") String userId,
                                                  @Param("includeLegacy") boolean includeLegacy);
    WorkingMemorySearchMessage selectScrollAnchor(@Param("sessionId") String sessionId,
                                                   @Param("messageId") long messageId,
                                                   @Param("userId") String userId,
                                                   @Param("includeLegacy") boolean includeLegacy);
    List<WorkingMemorySearchMessage> selectScrollBefore(@Param("sessionId") String sessionId,
                                                         @Param("messageId") long messageId,
                                                         @Param("roles") List<String> roles,
                                                         @Param("limit") int limit,
                                                         @Param("userId") String userId,
                                                         @Param("includeLegacy") boolean includeLegacy);
    List<WorkingMemorySearchMessage> selectScrollAfter(@Param("sessionId") String sessionId,
                                                        @Param("messageId") long messageId,
                                                        @Param("roles") List<String> roles,
                                                        @Param("limit") int limit,
                                                        @Param("userId") String userId,
                                                        @Param("includeLegacy") boolean includeLegacy);
    List<WorkingMemorySearchMessage> selectHistoryBySession(@Param("sessionId") String sessionId,
                                                             @Param("userId") String userId,
                                                             @Param("includeLegacy") boolean includeLegacy);
    List<Map<String, Object>> selectRecentSessions(@Param("limit") int limit,
                                                    @Param("userId") String userId,
                                                    @Param("includeLegacy") boolean includeLegacy);
    Map<String, Object> selectSessionSummary(@Param("sessionId") String sessionId,
                                              @Param("userId") String userId,
                                              @Param("includeLegacy") boolean includeLegacy);
}
