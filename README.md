# Integrating Oracle Deep Data Security into NestJS

This employee demo uses Azure login and Passport sessions. The application
imports the DeepSec integration from node-oracledb, supplies the authenticated
identity and keeps its existing database queries.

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
The interceptor is supplied by the driver; no implementation needs to be copied
into the application.

## Configure the existing Oracle pool

Add `endUserSecParams` to the application's existing pool or standalone
connection, as shown in [src/database/oracle-pool.ts](src/database/oracle-pool.ts).
These settings go directly to node-oracledb; the interceptor does not create
or manage connections. Each resource can supply its own settings.

Existing query methods stay unchanged: borrow a connection for one identity,
execute queries and release it in `finally`.

See the [driver integration guide](../drivers/node-oracledb/plugins/integrations/nestjs/README.md)
for the provider configuration.

## Driver integration code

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

## Run the demo

Fill in `.env` using `.env.example`, then run:

```sh
npm ci --ignore-scripts
npm run dev
```

Open the server URL, sign in with Azure and select **Load employees**.
