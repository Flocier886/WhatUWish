package com.flocier.infrastructure.dao;

import com.flocier.infrastructure.dao.po.UserInputRequestPO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface IUserInputRequestDao {
    int insert(UserInputRequestPO row);
    UserInputRequestPO selectByRequestId(@Param("requestId") String requestId);
    UserInputRequestPO selectByResumeRequestId(@Param("resumeRequestId") String resumeRequestId);
    List<UserInputRequestPO> selectByRunId(@Param("runId") String runId);
    List<UserInputRequestPO> selectPendingBySessionId(@Param("sessionId") String sessionId);

    int casAnswerPending(@Param("requestId") String requestId,
                         @Param("answerOptionId") String answerOptionId,
                         @Param("answerText") String answerText,
                         @Param("answersJson") String answersJson,
                         @Param("resumeRequestId") String resumeRequestId,
                         @Param("answeredAt") LocalDateTime answeredAt,
                         @Param("now") LocalDateTime now);

    int casClaimResume(@Param("requestId") String requestId, @Param("resumeRunId") String resumeRunId);
    int casReleaseResumeClaim(@Param("requestId") String requestId, @Param("resumeRunId") String resumeRunId);
    int casExpire(@Param("requestId") String requestId, @Param("now") LocalDateTime now);
    int casCancelByRunId(@Param("runId") String runId);
}
