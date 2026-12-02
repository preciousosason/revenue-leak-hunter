
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  resolveVerifiedCustomer,
  AccountError,
} from '../src/auth/accounts.js';

class D1 {
  constructor() {
    this.raw = new DatabaseSync(':memory:');
    this.raw.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE clients (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL,
        business TEXT,
        website TEXT,
        token_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE customer_accounts (
        client_id TEXT PRIMARY KEY,
        normalized_email TEXT NOT NULL UNIQUE,
        email_verified_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended','disabled')),
        avatar_url TEXT,
        registered_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        last_login_at TEXT,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(client_id) REFERENCES clients(id) ON DELETE CASCADE
      );
      CREATE TABLE auth_identities (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        provider TEXT NOT NULL CHECK(provider IN ('google','email')),
        provider_subject TEXT NOT NULL,
        email TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        last_used_at TEXT,
        FOREIGN KEY(client_id) REFERENCES customer_accounts(client_id) ON DELETE CASCADE,
        UNIQUE(provider, provider_subject),
        UNIQUE(client_id, provider)
      );
      CREATE TABLE auth_events (
        id TEXT PRIMARY KEY,
        client_id TEXT,
        event_type TEXT NOT NULL,
        provider TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(client_id) REFERENCES clients(id) ON DELETE SET NULL
      );
      CREATE TABLE customer_requests (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL REFERENCES clients(id),
        details TEXT NOT NULL
      );
    `);
  }

  prepare(sql) {
    const db = this;
    return {
      args: [],
      bind(...args) {
        this.args = args;
        return this;
      },
      async first() {
        return db.raw.prepare(sql).get(...this.args) ?? null;
      },
      async all() {
        const stmt = db.raw.prepare(sql);
        const rows = stmt.all(...this.args);
        return {
          results: rows,
          meta: {
            changes: Number(db.raw.prepare('SELECT changes() n').get().n)
          }
        };
      },
      async run() {
        const result = db.raw.prepare(sql).run(...this.args);
        return {
          meta: { changes: Number(result.changes) }
        };
      },
    };
  }

  async batch(statements) {
    this.raw.exec('BEGIN');
    try {
      const results = [];
      for (const statement of statements) {
        results.push(await statement.all());
      }
      this.raw.exec('COMMIT');
      return results;
    } catch (error) {
      this.raw.exec('ROLLBACK');
      throw error;
    }
  }
}

function makeEnv() {
  return { DB: new D1() };
}

function identity(overrides = {}) {
  return {
    provider: 'google',
    subject: 'google-sub-001',
    email: 'customer@example.test',
    emailVerified: true,
    name: 'Verified Customer',
    avatarUrl: 'https://images.example.test/avatar.png',
    ...overrides,
  };
}

function seedLegacy(
  env,
  {
    id = 'legacy-client-1',
    email = 'customer@example.test',
    name = 'Original Legacy Name'
  } = {}
) {
  env.DB.raw.prepare(`
    INSERT INTO clients(
      id, name, email, business, website,
      token_hash, created_at, updated_at
    )
    VALUES(?,?,?,?,?,?,?,?)
  `).run(
    id,
    name,
    email,
    'Original Business',
    'https://business.example.test',
    'legacy-token-hash',
    '2022-01-01T00:00:00.000Z',
    '2022-01-02T00:00:00.000Z'
  );

  env.DB.raw.prepare(`
    INSERT INTO customer_requests(id, client_id, details)
    VALUES(?,?,?)
  `).run(
    'request-' + id,
    id,
    'Keep this historical request'
  );

  return id;
}

function seedUnified(
  env,
  {
    clientId = 'unified-client-1',
    email = 'customer@example.test',
    status = 'active',
    provider = 'google',
    subject = 'google-sub-001'
  } = {}
) {
  env.DB.raw.prepare(`
    INSERT INTO clients(
      id, name, email, business, website,
      token_hash, created_at, updated_at
    )
    VALUES(?,?,?,?,?,?,?,?)
  `).run(
    clientId,
    'Existing Unified Name',
    email,
    null,
    null,
    'token',
    '2024-01-01',
    '2024-01-01'
  );

  env.DB.raw.prepare(`
    INSERT INTO customer_accounts(
      client_id, normalized_email, email_verified_at,
      status, registered_at, updated_at
    )
    VALUES(?,?,?,?,?,?)
  `).run(
    clientId,
    email.toLowerCase(),
    '2024-01-01',
    status,
    '2024-01-01',
    '2024-01-01'
  );

  env.DB.raw.prepare(`
    INSERT INTO auth_identities(
      id, client_id, provider, provider_subject,
      email, created_at, last_used_at
    )
    VALUES(?,?,?,?,?,?,?)
  `).run(
    'identity-1',
    clientId,
    provider,
    subject,
    email.toLowerCase(),
    '2024-01-01',
    '2024-01-01'
  );

  return clientId;
}

function expectAccountError(fn, code) {
  return assert.rejects(
    fn,
    error => error instanceof AccountError && error.code === code
  );
}

test(
  'legacy customer links to Google identity while retaining original client ID and records',
  async () => {
    const env = makeEnv();
    const clientId = seedLegacy(env);

    const result = await resolveVerifiedCustomer(env, identity());

    assert.equal(result.account.client_id, clientId);
    assert.equal(result.created, false);
    assert.equal(result.linked, true);

    assert.equal(
      env.DB.raw.prepare('SELECT COUNT(*) n FROM clients').get().n,
      1
    );

    assert.equal(
      env.DB.raw.prepare(
        'SELECT COUNT(*) n FROM customer_requests WHERE client_id=?'
      ).get(clientId).n,
      1
    );

    assert.equal(
      env.DB.raw.prepare(
        'SELECT provider FROM auth_identities WHERE client_id=?'
      ).get(clientId).provider,
      'google'
    );

    assert.equal(
      env.DB.raw.prepare(
        'SELECT name FROM clients WHERE id=?'
      ).get(clientId).name,
      'Original Legacy Name'
    );
  }
);

test(
  'legacy customer links to email OTP identity using normalized email',
  async () => {
    const env = makeEnv();

    const clientId = seedLegacy(env, {
      email: ' Customer@Example.Test '
    });

    const result = await resolveVerifiedCustomer(
      env,
      identity({
        provider: 'email',
        subject: undefined,
        email: 'CUSTOMER@example.test'
      })
    );

    assert.equal(result.account.client_id, clientId);

    assert.equal(
      env.DB.raw.prepare(
        'SELECT provider,provider_subject FROM auth_identities'
      ).get().provider,
      'email'
    );

    assert.equal(
      env.DB.raw.prepare(
        'SELECT provider_subject FROM auth_identities'
      ).get().provider_subject,
      'customer@example.test'
    );
  }
);

test(
  'returning customer can authenticate again with the same linked identity',
  async () => {
    const env = makeEnv();
    const clientId = seedLegacy(env);

    await resolveVerifiedCustomer(env, identity());

    const result = await resolveVerifiedCustomer(env, identity());

    assert.equal(result.account.client_id, clientId);
    assert.equal(result.linked, false);

    assert.equal(
      env.DB.raw.prepare(
        'SELECT COUNT(*) n FROM auth_identities WHERE client_id=?'
      ).get(clientId).n,
      1
    );
  }
);

test(
  'second verified provider links to the existing unified account',
  async () => {
    const env = makeEnv();
    const clientId = seedUnified(env);

    const result = await resolveVerifiedCustomer(
      env,
      identity({
        provider: 'email',
        subject: undefined
      })
    );

    assert.equal(result.account.client_id, clientId);
    assert.equal(result.linked, true);

    assert.equal(
      env.DB.raw.prepare(
        'SELECT COUNT(*) n FROM auth_identities WHERE client_id=?'
      ).get(clientId).n,
      2
    );
  }
);

test(
  'multiple legacy customers sharing an email are rejected without writes',
  async () => {
    const env = makeEnv();

    seedLegacy(env, { id: 'legacy-1' });
    seedLegacy(env, { id: 'legacy-2' });

    await expectAccountError(
      () => resolveVerifiedCustomer(env, identity()),
      'LEGACY_ACCOUNT_AMBIGUOUS'
    );

    assert.equal(
      env.DB.raw.prepare(
        'SELECT COUNT(*) n FROM customer_accounts'
      ).get().n,
      0
    );

    assert.equal(
      env.DB.raw.prepare(
        'SELECT COUNT(*) n FROM auth_identities'
      ).get().n,
      0
    );
  }
);

test('suspended unified account is rejected', async () => {
  const env = makeEnv();

  seedUnified(env, { status: 'suspended' });

  await expectAccountError(
    () => resolveVerifiedCustomer(
      env,
      identity({
        provider: 'email',
        subject: undefined
      })
    ),
    'ACCOUNT_UNAVAILABLE'
  );

  assert.equal(
    env.DB.raw.prepare(
      'SELECT COUNT(*) n FROM auth_identities'
    ).get().n,
    1
  );
});

test(
  'identity already owned by another customer cannot be moved or used for another email',
  async () => {
    const env = makeEnv();

    seedUnified(env, {
      clientId: 'owner-client',
      email: 'owner@example.test',
      subject: 'google-sub-001'
    });

    seedLegacy(env, {
      id: 'target-client',
      email: 'customer@example.test'
    });

    await expectAccountError(
      () => resolveVerifiedCustomer(env, identity()),
      'EMAIL_CHANGE_REQUIRED'
    );

    assert.equal(
      env.DB.raw.prepare(
        "SELECT client_id FROM auth_identities WHERE provider_subject='google-sub-001'"
      ).get().client_id,
      'owner-client'
    );

    assert.equal(
      env.DB.raw.prepare(
        "SELECT COUNT(*) n FROM customer_accounts WHERE client_id='target-client'"
      ).get().n,
      0
    );
  }
);

test(
  'a different identity cannot replace the provider already linked to an account',
  async () => {
    const env = makeEnv();

    const clientId = seedUnified(env, {
      subject: 'original-google-sub'
    });

    await expectAccountError(
      () => resolveVerifiedCustomer(
        env,
        identity({ subject: 'different-google-sub' })
      ),
      'PROVIDER_ALREADY_LINKED'
    );

    assert.equal(
      env.DB.raw.prepare(
        'SELECT COUNT(*) n FROM auth_identities WHERE client_id=?'
      ).get(clientId).n,
      1
    );
  }
);

test(
  'new customer with no legacy record receives one new account and identity',
  async () => {
    const env = makeEnv();

    const result = await resolveVerifiedCustomer(env, identity());

    assert.equal(result.created, true);
    assert.equal(result.linked, false);
    assert.equal(result.account.normalized_email, 'customer@example.test');

    assert.equal(
      env.DB.raw.prepare('SELECT COUNT(*) n FROM clients').get().n,
      1
    );

    assert.equal(
      env.DB.raw.prepare('SELECT COUNT(*) n FROM customer_accounts').get().n,
      1
    );

    assert.equal(
      env.DB.raw.prepare('SELECT COUNT(*) n FROM auth_identities').get().n,
      1
    );
  }
);

test(
  'unverified identities cannot create or link accounts',
  async () => {
    const env = makeEnv();

    seedLegacy(env);

    await expectAccountError(
      () => resolveVerifiedCustomer(
        env,
        identity({ emailVerified: false })
      ),
      'EMAIL_NOT_VERIFIED'
    );

    assert.equal(
      env.DB.raw.prepare(
        'SELECT COUNT(*) n FROM customer_accounts'
      ).get().n,
      0
    );
  }
);
