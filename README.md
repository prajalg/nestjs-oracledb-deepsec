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
