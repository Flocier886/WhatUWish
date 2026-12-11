package com.flocier.infrastructure.adapter.repository.mysql;

import com.flocier.domain.user.adapter.repository.IUserAccountRepository;
import com.flocier.domain.user.model.entity.UserAccount;
import com.flocier.domain.user.model.enums.UserAccountStatus;
import com.flocier.domain.user.model.query.UserAccountQuery;
import com.flocier.infrastructure.dao.IUserAccountDao;
import com.flocier.infrastructure.dao.po.UserAccountPO;
import com.flocier.types.auth.UserRole;
import com.flocier.types.auth.exception.AuthValidationException;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Optional;

/** MySQL 账号仓储；登录名冲突统一转换为可展示的业务错误。 */
@Repository
@RequiredArgsConstructor
public class UserAccountRepository implements IUserAccountRepository {

    private final IUserAccountDao dao;

    @Override
    public Optional<UserAccount> findByLoginName(String loginName) {
        return Optional.ofNullable(dao.selectByLoginName(loginName)).map(this::toDomain);
    }

    @Override
    public Optional<UserAccount> findByUserId(String userId) {
        return Optional.ofNullable(dao.selectByUserId(userId)).map(this::toDomain);
    }

    @Override
    public boolean existsByLoginName(String loginName) {
        return dao.selectByLoginName(loginName) != null;
    }

    @Override
    public long countAccounts() {
        return dao.countAll();
    }

    @Override
    public void insert(UserAccount account) {
        try {
            if (dao.insert(toPo(account)) != 1) {
                throw new IllegalStateException("账号创建失败");
            }
        } catch (DuplicateKeyException duplicate) {
            throw new AuthValidationException("LOGIN_NAME_EXISTS", "登录名已被占用");
        }
    }

    @Override
    public void update(UserAccount account) {
        if (dao.update(toPo(account)) != 1) {
            throw new IllegalStateException("账号更新失败");
        }
    }

    @Override
    public void updateLastLogin(String userId, Instant lastLoginAt) {
        dao.updateLastLogin(userId, toLocal(lastLoginAt));
    }

    @Override
    public List<UserAccount> findPage(UserAccountQuery query) {
        return dao.selectPage(query).stream().map(this::toDomain).toList();
    }

    @Override
    public long count(UserAccountQuery query) {
        return dao.countByQuery(query);
    }

    @Override
    public List<UserAccount> findEnabledAdminsForUpdate() {
        return dao.selectEnabledAdminsForUpdate().stream().map(this::toDomain).toList();
    }

    private UserAccount toDomain(UserAccountPO po) {
        return UserAccount.builder()
                .userId(po.getUserId())
                .loginName(po.getLoginName())
                .passwordHash(po.getPasswordHash())
                .nickname(po.getNickname())
                .role(UserRole.fromClaim(po.getRole()))
                .status(UserAccountStatus.from(po.getStatus()))
                .lastLoginAt(toInstant(po.getLastLoginAt()))
                .deleted(Boolean.TRUE.equals(po.getDeleted()))
                .createdAt(toInstant(po.getCreateTime()))
                .updatedAt(toInstant(po.getUpdateTime()))
                .build();
    }

    private UserAccountPO toPo(UserAccount account) {
        UserAccountPO po = new UserAccountPO();
        po.setUserId(account.getUserId());
        po.setLoginName(account.getLoginName());
        po.setPasswordHash(account.getPasswordHash());
        po.setNickname(account.getNickname());
        po.setRole(account.getRole() == null ? UserRole.USER.name() : account.getRole().name());
        po.setStatus((account.getStatus() == null ? UserAccountStatus.DISABLED : account.getStatus()).name());
        po.setLastLoginAt(toLocal(account.getLastLoginAt()));
        po.setDeleted(account.isDeleted());
        po.setCreateTime(toLocal(account.getCreatedAt()));
        po.setUpdateTime(toLocal(account.getUpdatedAt()));
        return po;
    }

    private LocalDateTime toLocal(Instant instant) {
        return instant == null ? null : LocalDateTime.ofInstant(instant, ZoneId.systemDefault());
    }

    private Instant toInstant(LocalDateTime time) {
        return time == null ? null : time.atZone(ZoneId.systemDefault()).toInstant();
    }
}
