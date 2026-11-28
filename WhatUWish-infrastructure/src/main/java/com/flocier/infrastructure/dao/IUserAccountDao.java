package com.flocier.infrastructure.dao;

import com.flocier.infrastructure.dao.po.UserAccountPO;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.time.LocalDateTime;

/** user_account 表操作；登录名唯一性由数据库唯一键最终保证。 */
@Mapper
public interface IUserAccountDao {

    int insert(UserAccountPO account);

    UserAccountPO selectByLoginName(String loginName);

    UserAccountPO selectByUserId(String userId);

    long countAll();

    int update(UserAccountPO account);

    int updateLastLogin(@Param("userId") String userId, @Param("lastLoginAt") LocalDateTime lastLoginAt);
}
