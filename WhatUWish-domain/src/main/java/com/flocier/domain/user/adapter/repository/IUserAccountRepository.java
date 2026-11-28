package com.flocier.domain.user.adapter.repository;

import com.flocier.domain.user.model.entity.UserAccount;

import java.time.Instant;
import java.util.Optional;

/** 用户账号仓储。登录名一律按规范化后的值查询。 */
public interface IUserAccountRepository {

    Optional<UserAccount> findByLoginName(String loginName);

    Optional<UserAccount> findByUserId(String userId);

    boolean existsByLoginName(String loginName);

    /** 用于判断是否需要在首次启动时创建引导管理员。 */
    long countAccounts();

    void insert(UserAccount account);

    void update(UserAccount account);

    void updateLastLogin(String userId, Instant lastLoginAt);
}
