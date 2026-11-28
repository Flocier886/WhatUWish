package com.flocier.infrastructure.dao;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import com.flocier.infrastructure.dao.po.AiAgentBrowserSession;

import java.time.LocalDateTime;

/**
 * Owner-to-Agent Browser session mapping DAO.
 */
@Mapper
public interface IAiAgentBrowserSessionDao {

    int insert(AiAgentBrowserSession row);

    AiAgentBrowserSession queryByOwnerKey(@Param("ownerKey") String ownerKey);

    /** 同 owner 且同用户才返回；跨用户读取为空。 */
    AiAgentBrowserSession queryByOwnerKeyAndUser(@Param("ownerKey") String ownerKey,
                                                 @Param("userId") String userId);

    AiAgentBrowserSession queryByAgentBrowserName(@Param("agentBrowserName") String agentBrowserName);

    int updateSession(AiAgentBrowserSession row);

    int updateLastUsedAt(@Param("ownerKey") String ownerKey, @Param("lastUsedAt") LocalDateTime lastUsedAt);

    int deleteByOwnerKey(@Param("ownerKey") String ownerKey);
}
