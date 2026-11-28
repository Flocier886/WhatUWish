package com.flocier.test.auth.support;

import com.flocier.domain.user.adapter.repository.IUserAccountRepository;
import com.flocier.domain.user.model.entity.UserAccount;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

/** 账号测试替身；登录名唯一，update 以登录名为键覆盖。 */
public class InMemoryUserAccountRepository implements IUserAccountRepository {

    private final Map<String, UserAccount> accounts = new LinkedHashMap<>();

    @Override
    public Optional<UserAccount> findByLoginName(String loginName) {
        return Optional.ofNullable(accounts.get(loginName));
    }

    @Override
    public Optional<UserAccount> findByUserId(String userId) {
        return accounts.values().stream().filter(account -> account.getUserId().equals(userId)).findFirst();
    }

    @Override
    public boolean existsByLoginName(String loginName) {
        return accounts.containsKey(loginName);
    }

    @Override
    public long countAccounts() {
        return accounts.size();
    }

    @Override
    public void insert(UserAccount account) {
        if (accounts.containsKey(account.getLoginName())) {
            throw new IllegalStateException("duplicate login name");
        }
        accounts.put(account.getLoginName(), account);
    }

    @Override
    public void update(UserAccount account) {
        accounts.put(account.getLoginName(), account);
    }

    @Override
    public void updateLastLogin(String userId, Instant lastLoginAt) {
        findByUserId(userId).ifPresent(account -> account.recordLogin(lastLoginAt));
    }
}
