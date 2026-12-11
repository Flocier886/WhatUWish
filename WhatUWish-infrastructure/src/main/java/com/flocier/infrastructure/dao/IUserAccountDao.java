package com.flocier.infrastructure.dao;

import com.flocier.domain.user.model.query.UserAccountQuery;
import com.flocier.infrastructure.dao.po.UserAccountPO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.time.LocalDateTime;
import java.util.List;

/** user_account 表操作；登录名唯一性由数据库唯一键最终保证。 */
@Mapper
public interface IUserAccountDao {

    int insert(UserAccountPO account);

    UserAccountPO selectByLoginName(String loginName);

    UserAccountPO selectByUserId(String userId);

    long countAll();

    int update(UserAccountPO account);

    int updateLastLogin(@Param("userId") String userId, @Param("lastLoginAt") LocalDateTime lastLoginAt);

    List<UserAccountPO> selectPage(@Param("query") UserAccountQuery query);

    long countByQuery(@Param("query") UserAccountQuery query);

    /** 可用 ADMIN 加行锁读取；调用方必须在事务内使用。 */
    List<UserAccountPO> selectEnabledAdminsForUpdate();
}
