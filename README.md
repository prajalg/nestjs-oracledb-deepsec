# Integrating Oracle Deep Data Security into NestJS

This employee demo uses Azure login and Passport sessions. The application
imports the DeepSec integration from node-oracledb, supplies the authenticated
identity and keeps its existing database queries.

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
The interceptor is supplied by the driver; no implementation needs to be copied
into the application.
The demo explicitly configures the same mapping as the default. Apps with
another auth shape can change this callback and include roles/attributes.
Without custom mapping, omit `DeepSecModule` and provide `DeepSecInterceptor`
directly, as before. Importing the module never enables global interception.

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

The driver supplies both `DeepSecInterceptor` and `DeepSecModule` in one
[`index.js`](../drivers/node-oracledb/plugins/integrations/nestjs/index.js) file.
The interceptor propagates identity metadata; the optional module configures
how that metadata is read. `index.d.ts` supplies their TypeScript declarations.

The mapper can supply `endUserToken`, `dataRoles` and `attributes`. Without a
mapper, the interceptor defaults to `request.user.accessToken`. The demo
configures the mapper once in `src/app.module.ts` and keeps
`@UseInterceptors(DeepSecInterceptor)` on the employee controller. Module
configuration is available app-wide; interception is still explicit.

The following code is shipped by the driver; it does not need to be copied
into this app.

<details>
<summary>Driver integration: <code>index.js</code></summary>

```js
'use strict';

const { Injectable, Inject, Optional, Module, UnauthorizedException } =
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

module.exports = { DeepSecInterceptor, DeepSecModule };
```

</details>

`index.js` exposes both public imports; `index.d.ts` provides their declarations. Each existing pool or connection still receives its
own `endUserSecParams` directly from the application.

## Run the demo

Fill in `.env` using `.env.example`, then run:

```sh
npm ci --ignore-scripts
npm run dev
```

Open the server URL, sign in with Azure and select **Load employees**.
