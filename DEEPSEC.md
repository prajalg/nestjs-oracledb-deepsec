# Use the driver DeepSec interceptor

1. Import `DeepSecInterceptor` from `oracledb/plugins/integrations/nestjs` and
   add it to the existing controller module's `providers`.
2. Apply `@UseInterceptors(DeepSecInterceptor)` to protected controllers or
   handlers. Existing authentication must establish `request.user.accessToken`.
3. Configure `endUserSecParams` on each existing pool or standalone connection.
   These settings go directly to node-oracledb; the interceptor does not receive
   them or manage connections.

```ts
const pool = await oracledb.createPool({
  ...existingPoolOptions,
  endUserSecParams: {
    spiType: 'azure', authFlow: 'onBehalfOf',
    clientId: process.env.AZURE_DB_CLIENT_ID,
    clientSecret: process.env.AZURE_DB_CLIENT_CREDENTIAL,
    authority: process.env.AZURE_DB_AUTHORITY,
    scopes: process.env.AZURE_DB_SCOPES!.split(/[\s,]+/).filter(Boolean),
  },
});
// Standalone: oracledb.getConnection({ ...options, endUserSecParams: ... }).
```

Load the integration before resource creation and validate environment variables
at startup. Azure OBO requires `@azure/msal-node` and a configured database
identity provider. The incoming token targets the middle-tier API; the database
scope identifies the downstream resource.

The driver subscribes to the handler inside `runWithContext({ endUserToken }, ...)`.
Query methods remain unchanged. With default connection-level resolution,
borrow for one identity, run queries, then release in `finally`.

Login and health remain outside interception. The interceptor checks token
presence, not authenticity, and is not an authorization boundary. Database
privileges and policies must prevent unintended access without end-user context.
Avoid passing request identity unintentionally to long-lived background work.
