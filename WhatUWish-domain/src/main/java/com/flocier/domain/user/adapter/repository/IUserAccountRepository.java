package com.flocier.domain.user.adapter.repository;

import com.flocier.domain.user.model.entity.UserAccount;
import com.flocier.domain.user.model.query.UserAccountQuery;

import java.time.Instant;
import java.util.List;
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

    /** 管理端分页查询；过滤、排序与分页必须在 SQL 内完成，保证 total 与顺序一致。 */
    List<UserAccount> findPage(UserAccountQuery query);

    /** 与 {@link #findPage(UserAccountQuery)} 相同过滤条件下的总数。 */
    long count(UserAccountQuery query);

    /**
     * 锁定读取当前可用（未注销且启用）的 ADMIN 行。必须在写事务内调用，
     * 用于最后一个可用管理员保护。
     */
    List<UserAccount> findEnabledAdminsForUpdate();
}
