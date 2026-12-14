# NestJS + Oracle Deep Data Security

Employee demo with Azure device login, Passport sessions and an application-owned
Oracle pool. The DeepSec interceptor is imported from the local node-oracledb
driver and reads the authenticated HTTP `request.user.accessToken`.

## Run

```sh
npm ci --ignore-scripts
npm run dev
```

Keep the existing ignored `.env`, or copy `.env.example` and fill in your local
configuration. Open the URL printed by the server, sign in with Azure and load
employees. Ctrl+C stops the server. This is a local HTTP demo.

## Driver code used by this branch

- **Demo branch:** `feat/driver-basic-deepsec-interceptor`.
- **Matching driver branch:** `feat/driver-basic-deepsec-interceptor` in `../drivers/node-oracledb`.
- **Import path:** `oracledb/plugins/integrations/nestjs`.

This version uses only the driver's
[`deepsec.interceptor.js`](../drivers/node-oracledb/plugins/integrations/nestjs/deepsec.interceptor.js).
It reads `request.user.accessToken`, checks token presence and subscribes to the
handler inside the driver's `runWithContext({ endUserToken }, ...)`.
There is no `DeepSecModule`, mapping callback or role/attribute mapping.

The app provides `DeepSecInterceptor` and attaches it with
`@UseInterceptors(DeepSecInterceptor)`. The following code is shipped by the
driver; it does not need to be copied into this app.

<details>
<summary>Driver interceptor: <code>deepsec.interceptor.js</code></summary>

```js
'use strict';

const { Injectable, UnauthorizedException } =
  require('@nestjs/common');
const { Observable } = require('rxjs');
const oracledb = require('oracledb');
require('../../token/endUserSecurityProvider');

const provider = oracledb.getSecurityContextProvider();
class DeepSecInterceptor {
  intercept(context, next) {
    // Authentication establishes request.user before this interceptor runs.
    const request = context.switchToHttp().getRequest();
    const endUserToken = request.user?.accessToken;
    if (typeof endUserToken !== 'string' || !endUserToken.trim()) {
      throw new UnauthorizedException('End-user token required');
    }

    // Subscribe within the identity scope and return subscription cleanup.
    return new Observable(subscriber => {
      return provider.runWithContext(
        { endUserToken },
        () => next.handle().subscribe(subscriber)
      );
    });
  }
}

// JavaScript equivalent of TypeScript's @Injectable() decorator.
Injectable()(DeepSecInterceptor);

module.exports = { DeepSecInterceptor };
```

</details>

`index.js` exposes the public imports; the matching `.d.ts` files provide
TypeScript declarations. Each existing pool or connection still receives its
own `endUserSecParams` directly from the application.

Switch both repos to the matching branches before running `npm ci --ignore-scripts`
in this demo, so its installed local driver matches the code shown here.

## Integration

```ts
// src/app.module.ts — add to the existing providers.
import { DeepSecInterceptor } from 'oracledb/plugins/integrations/nestjs';

providers: [EmployeesService, AzureSessionGuard, DeepSecInterceptor]
```

```ts
// src/employees/employees.controller.ts
import { DeepSecInterceptor } from 'oracledb/plugins/integrations/nestjs';

@UseInterceptors(DeepSecInterceptor)
@Controller('api')
export class EmployeesController { /* Existing guarded handlers. */ }
```

Apply interception to a controller or handler. Login and health have no
interceptor attached. Existing authentication, `endUserSecParams` pool settings
and SQL stay app-owned. The app retains CLS for its existing authentication
context; this interceptor reads `request.user` directly and does not use CLS.
There are no local DeepSec interceptor files or custom DeepSec decorators.

## Local driver

The dependency points to `../drivers/node-oracledb`; `.npmrc` uses
`install-links=true` so its optional NestJS and Azure dependencies resolve from
the app. After driver edits, run `npm ci --ignore-scripts` to refresh the local
copy, then rebuild. This development integration is not in released 26.0.0.

## Tests

```sh
npm test
```

Tests use real Nest HTTP routing, Passport sessions and driver asynchronous
context, with Azure and Oracle network calls replaced by fixtures. Coverage
includes explicit controller registration, concurrent identity isolation,
missing tokens, query failure/release and subscription cleanup. Live Azure OBO
and database policies require a separate live test.

See [DEEPSEC.md](DEEPSEC.md) for pool configuration and the
[driver integration guide](../drivers/node-oracledb/plugins/integrations/nestjs/README.md).
