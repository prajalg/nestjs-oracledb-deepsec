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

- **Demo branch:** `feat/driver-deepsec-interceptor`.
- **Matching driver branch:** `feat/driver-deepsec-interceptor` in `../drivers/node-oracledb`.
- **Import path:** `oracledb/plugins/integrations/nestjs`.

This version uses two driver files:

- [`deepsec.interceptor.js`](../drivers/node-oracledb/plugins/integrations/nestjs/deepsec.interceptor.js): reads the configured identity mapping, checks token presence, copies supported metadata and subscribes to the handler inside `runWithContext`.
- [`deepsec.module.js`](../drivers/node-oracledb/plugins/integrations/nestjs/deepsec.module.js): implements `DeepSecModule.forRoot({ mapSecurityContext })` and provides its configuration to the interceptor.

The mapper can supply `endUserToken`, `dataRoles` and `attributes`. Without a
mapper, the interceptor defaults to `request.user.accessToken`. The demo
configures the mapper once in `src/app.module.ts` and keeps
`@UseInterceptors(DeepSecInterceptor)` on the employee controller. Module
configuration is available app-wide; interception is still explicit.

The following code is shipped by the driver; it does not need to be copied
into this app.

<details>
<summary>Driver interceptor: <code>deepsec.interceptor.js</code></summary>

```js
'use strict';

const { Injectable, Inject, Optional, UnauthorizedException } =
  require('@nestjs/common');
const { Observable } = require('rxjs');
const oracledb = require('oracledb');
require('../../token/endUserSecurityProvider');

const provider = oracledb.getSecurityContextProvider();
const DEEPSEC_OPTIONS = Symbol('NESTJS_DEEPSEC_OPTIONS');

class DeepSecInterceptor {
  constructor(options = {}) {
    this._mapSecurityContext = options.mapSecurityContext ??
      (request => ({ endUserToken: request.user?.accessToken }));
    if (typeof this._mapSecurityContext !== 'function') {
      throw new TypeError('mapSecurityContext must be a function');
    }
  }

  intercept(context, next) {
    // Authentication establishes request.user before this interceptor runs.
    const request = context.switchToHttp().getRequest();
    const mapped = this._mapSecurityContext(request);
    const endUserToken = mapped?.endUserToken;
    if (typeof endUserToken !== 'string' || !endUserToken.trim()) {
      throw new UnauthorizedException('End-user token required');
    }

    // Snapshot supported fields without erasing per-resource defaults.
    const metadata = { endUserToken };
    if (mapped.dataRoles !== undefined) {
      metadata.dataRoles = structuredClone(mapped.dataRoles);
    }
    if (mapped.attributes !== undefined) {
      metadata.attributes = structuredClone(mapped.attributes);
    }

    // Subscribe within the identity scope and return subscription cleanup.
    return new Observable(subscriber => {
      return provider.runWithContext(
        metadata,
        () => next.handle().subscribe(subscriber)
      );
    });
  }
}

// JavaScript equivalent of TypeScript's @Injectable() decorator.
Injectable()(DeepSecInterceptor);
Inject(DEEPSEC_OPTIONS)(DeepSecInterceptor, undefined, 0);
Optional()(DeepSecInterceptor, undefined, 0);

// The options token is shared internally with DeepSecModule.
module.exports = { DeepSecInterceptor, DEEPSEC_OPTIONS };
```

</details>

<details>
<summary>Optional driver configuration module: <code>deepsec.module.js</code></summary>

```js
'use strict';

const { Module } = require('@nestjs/common');
const { DeepSecInterceptor, DEEPSEC_OPTIONS } =
  require('./deepsec.interceptor.js');

class DeepSecModule {
  static forRoot(options = {}) {
    return {
      module: DeepSecModule,
      global: true,
      providers: [
        { provide: DEEPSEC_OPTIONS, useValue: options },
        DeepSecInterceptor
      ],
      // Nest also instantiates decorator-bound interceptors in the consumer
      // module. Export options so those instances use the same mapping.
      exports: [DeepSecInterceptor, DEEPSEC_OPTIONS]
    };
  }
}

Module({})(DeepSecModule);

module.exports = { DeepSecModule };
```

</details>

`index.js` exposes the public imports; the matching `.d.ts` files provide
TypeScript declarations. Each existing pool or connection still receives its
own `endUserSecParams` directly from the application.

Switch both repos to the matching branches before running `npm ci --ignore-scripts`
in this demo, so its installed local driver matches the code shown here.

## Integration

```ts
// src/app.module.ts — optional mapping configured once.
import { DeepSecModule } from 'oracledb/plugins/integrations/nestjs';

imports: [
  DeepSecModule.forRoot({
    mapSecurityContext: request => ({ endUserToken: request.user?.accessToken }),
  }),
  // Existing modules.
]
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
The demo explicitly configures the same mapping as the default. Apps with
another auth shape can change this callback and include roles/attributes.
Without custom mapping, omit `DeepSecModule` and provide `DeepSecInterceptor`
directly, as before. Importing the module never enables global interception.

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
