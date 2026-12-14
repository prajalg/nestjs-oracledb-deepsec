const { test } = require('node:test');

const assert = require('node:assert/strict');
const { Module, Controller, Get, UseGuards, UseInterceptors, ServiceUnavailableException, UnauthorizedException } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { Observable } = require('rxjs');
const oracledb = require('oracledb');
const { DeepSecInterceptor } = require('oracledb/plugins/integrations/nestjs');
const provider = oracledb.getSecurityContextProvider();
const decorate = (decorator, type, name) => decorator(type.prototype, name,
  Object.getOwnPropertyDescriptor(type.prototype, name));

async function start(identityForRequest = request => ({
  accessToken: request.headers['x-fixture-user']
}), concurrentQueries = 1) {
  const stats = { borrowed: 0, released: 0, executed: 0 };
  let releaseQueries;
  const ready = new Promise(resolve => {
    releaseQueries = resolve;
  });
  // Only external Oracle I/O is substituted; Nest and driver context are real.
  const pool = {
    getConnection() {
      stats.borrowed++;
      const identity = provider.getCurrentContext();
      return Promise.resolve({
        async execute() {
          stats.executed++;
          if (stats.executed === concurrentQueries) {
            releaseQueries();
          }
          await ready;
          assert.equal(provider.getCurrentContext(), identity);
          if (identity?.endUserToken === 'sql-error') {
            throw new ServiceUnavailableException('Fixture SQL error');
          }
          return { rows: [{ identity: identity?.endUserToken ?? null }] };
        },
        close() {
          stats.released++;
          return Promise.resolve();
        },
      });
    },
  };
  class AuthGuard {
    canActivate(context) {
      assert.equal(provider.getCurrentContext(), null, 'authentication precedes propagation');
      const request = context.switchToHttp().getRequest();
      // Test-only stand-in for an authentication result, never used in the app.
      request.user = identityForRequest(request);
      if (request.headers['x-deny']) {
        throw new UnauthorizedException();
      }
      return true;
    }
  }
  async function query() {
    const connection = await pool.getConnection();
    try {
      return (await connection.execute('select * from employees')).rows;
    } finally {
      await connection.close();
    }
  }
  class Employees {
    query() {
      return query();
    }
  }
  Controller('employees')(Employees);
  UseGuards(AuthGuard)(Employees);
  UseInterceptors(DeepSecInterceptor)(Employees);
  decorate(Get(), Employees, 'query');
  class Reports {
    query() {
      return query();
    }
  }
  Controller('reports')(Reports);
  UseGuards(AuthGuard)(Reports);
  decorate(Get(), Reports, 'query');
  class Health {
    query() {
      return { scoped: provider.getCurrentContext() !== null };
    }
  }
  Controller('health')(Health);
  decorate(Get(), Health, 'query');
  class GuardedPublic {
    query() {
      return { scoped: provider.getCurrentContext() !== null };
    }
  }
  Controller('guarded-public')(GuardedPublic);
  UseGuards(AuthGuard)(GuardedPublic);
  decorate(Get(), GuardedPublic, 'query');
  class App {}
  Module({ controllers: [Employees, Reports, Health, GuardedPublic], providers: [AuthGuard, DeepSecInterceptor] })(App);
  const app = await NestFactory.create(App, { logger: false, abortOnError: false });
  await app.listen(0, '127.0.0.1');
  return { app, base: await app.getUrl(), stats };
}

test('HTTP registration isolates concurrent users and leaves the public health route unscoped', async () => {
  const { app, base, stats } = await start(undefined, 12);
  try {
    const users = Array.from({ length: 12 }, (_, index) => index % 2 ? 'alice' : 'bob');
    const results = await Promise.all(users.map(async user => {
      const response = await fetch(`${base}/employees`, { headers: { 'x-fixture-user': user } });
      assert.equal(response.status, 200);
      return response.json();
    }));
    assert.deepStrictEqual(results, users.map(identity => [{ identity }]));
    assert.deepStrictEqual(stats, { borrowed: 12, released: 12, executed: 12 });
    assert.deepStrictEqual(await (await fetch(`${base}/health`)).json(), { scoped: false });
    assert.equal(provider.getCurrentContext(), null);
  } finally {
    await app.close();
  }
});

test('controllers without the interceptor stay unscoped and guards remain active', async () => {
  const { app, base } = await start();
  try {
    const response = await fetch(`${base}/reports`, { headers: { 'x-fixture-user': 'alice' } });
    assert.equal(response.status, 200);
    assert.deepStrictEqual(await response.json(), [{ identity: null }]);
    const missing = await fetch(`${base}/reports`);
    assert.equal(missing.status, 200);
    assert.deepStrictEqual(
      await (await fetch(`${base}/guarded-public`)).json(), { scoped: false });
    // Absence of DeepSec interception does not disable authentication.
    assert.equal((await fetch(`${base}/guarded-public`, { headers: { 'x-deny': 'true' } })).status, 401);
  } finally {
    await app.close();
  }
});

test('missing or malformed tokens fail before borrowing or executing', async () => {
  const identities = [undefined, null, {}, { accessToken: null }, { accessToken: 123 },
    { accessToken: {} }, { accessToken: '' }, { accessToken: ' \t\n' }];
  let index = 0;
  const { app, base, stats } = await start(() => identities[index++]);
  try {
    for (let count = 0; count < identities.length; count++) {
      const response = await fetch(`${base}/employees`, { headers: { Authorization: 'Bearer must-not-use' } });
      assert.equal(response.status, 401);
      assert.equal((await response.json()).message, 'End-user token required');
    }
    assert.equal(stats.borrowed, 0);
    assert.equal(stats.executed, 0);
  } finally {
    await app.close();
  }
});

test('SQL errors release the connection and do not leak identity to subsequent requests', async () => {
  const { app, base, stats } = await start();
  try {
    assert.equal((await fetch(`${base}/employees`, { headers: { 'x-fixture-user': 'sql-error' } })).status, 503);
    assert.equal(stats.released, 1);
    const response = await fetch(`${base}/employees`, { headers: { 'x-fixture-user': 'bob' } });
    assert.equal(response.status, 200);
    assert.deepStrictEqual(await response.json(), [{ identity: 'bob' }]);
    assert.equal(stats.released, 2);
    assert.equal(provider.getCurrentContext(), null);
  } finally {
    await app.close();
  }
});

test('lazy subscription scopes asynchronous work and preserves completion/error/cancellation cleanup', async () => {
  const { app } = await start();
  const interceptor = app.get(DeepSecInterceptor);
  try {
    for (const ending of ['complete', 'error', 'cancel']) {
      let handled = 0, teardowns = 0;
      const context = {
        getHandler: () => DeepSecInterceptor.prototype.intercept, getClass: () => DeepSecInterceptor,
        switchToHttp: () => ({ getRequest: () => ({ user: { accessToken: 'fixture-observable' } }) }),
      };
      const handler = { handle: () => new Observable(subscriber => {
        handled++;
        assert.equal(provider.getCurrentContext().endUserToken, 'fixture-observable');
        const timer = setTimeout(() => {
          assert.equal(provider.getCurrentContext().endUserToken, 'fixture-observable');
          if (ending === 'error') subscriber.error(new Error('Fixture stream error'));
          else if (ending === 'complete') {
            subscriber.next('done'); subscriber.complete();
          }
        }, 1);
        return () => {
          clearTimeout(timer); teardowns++;
        };
      }) };
      const stream = interceptor.intercept(context, handler);
      assert.equal(handled, 0);
      assert.equal(provider.getCurrentContext(), null);
      await new Promise((resolve, reject) => {
        const subscription = stream.subscribe({
          error(error) {
            if (ending === 'error') {
              assert.equal(error.message, 'Fixture stream error'); resolve();
            } else reject(error);
          }, complete: resolve,
        });
        if (ending === 'cancel') {
          subscription.unsubscribe(); resolve();
        }
      });
      assert.equal(handled, 1);
      assert.equal(teardowns, 1);
      assert.equal(provider.getCurrentContext(), null);
    }
  } finally {
    await app.close();
  }
});
