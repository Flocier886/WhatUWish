package com.flocier.infrastructure.dao;

import com.flocier.domain.agent.runtime.memory.WorkingMemoryMessage;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Mapper;

import java.util.List;

/** 工作记忆消息表的 MyBatis 访问入口。 */
@Mapper
public interface IWorkingMemoryMessageDao {
    /** 按所属轮次和消息顺序恢复原生模型消息。 */
    List<WorkingMemoryMessage> selectByTurnIds(@Param("turnIds") List<Long> turnIds);
    WorkingMemoryMessage selectByTurnAndSeq(@Param("turnId") long turnId, @Param("seqNo") int seqNo);
    void insert(WorkingMemoryMessage message);
}
