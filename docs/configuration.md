# Configuration

[`src/config/config.js`](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/config/config.js) defines and validates configuration with Convict. Production, development and test defaults are determined by exact `NODE_ENV` values. Times below are in milliseconds.

## Server and assets

| Environment variable     | Default                                 | Purpose                                                                                                                               |
| ------------------------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`               | Not set by config                       | Selects environment-dependent defaults.                                                                                               |
| `HOST`                   | `0.0.0.0`                               | Bind address.                                                                                                                         |
| `PORT`                   | `3000`                                  | Bind port.                                                                                                                            |
| `SERVICE_VERSION`        | `null`                                  | Version included in ECS log configuration.                                                                                            |
| `ASSET_PATH`             | `/public`                               | Template asset prefix and production/test static route.                                                                               |
| `STATIC_CACHE_TIMEOUT`   | `604800000`                             | Static route cache lifetime, one week.                                                                                                |
| `ENABLE_SECURE_CONTEXT`  | `true` in production, otherwise `false` | Exposed as a config value, but not used to conditionally register the secure-context plugin.                                          |
| `HTTP_PROXY`             | `null`                                  | HTTP proxy configuration value.                                                                                                       |
| `ENVIRONMENT`            | `local`                                 | CDP environment, injected by the platform; one of `local`, `infra-dev`, `management`, `dev`, `test`, `perf-test`, `ext-test`, `prod`. |
| `NOTIFICATION_API_URL`   | Derived from `ENVIRONMENT`              | Base URL of the fish notification backend; see [Notification journey](notification-journey.md).                                       |
| `GOOGLE_TAG_MANAGER_KEY` | Empty string                            | Tag Manager container ID; see [Cookie consent](cookie-consent.md).                                                                    |

The service name is fixed in configuration as `trade-imports-fish-importer-fe`. The service navigation display name, `insServiceName`, defaults to `Import notification service`. `NOTIFICATION_API_URL` defaults to `http://localhost:8085` when `ENVIRONMENT` is `local`, and to `https://trade-imports-fish-be.{ENVIRONMENT}.cdp-int.defra.cloud` in CDP environments; set it explicitly to override. An `ENVIRONMENT` value outside the listed set fails config validation at startup.

Config exposes `HTTP_PROXY`; the application code does not itself configure an outbound HTTP client with this value.

Logging and tracing settings are described in [Logging and observability](logging-and-observability.md).

## Environment mode flags

| Config key      | Derived from                 | Purpose                              |
| --------------- | ---------------------------- | ------------------------------------ |
| `isProduction`  | `NODE_ENV === 'production'`  | Enables production runtime defaults. |
| `isDevelopment` | `NODE_ENV === 'development'` | Indicates development environment.   |
| `isTest`        | `NODE_ENV === 'test'`        | Indicates test environment.          |

These flags are computed from `NODE_ENV` at startup and determine service behavior such as caching and logging format. Commodity fallback uses the CDP deployment environment (`ENVIRONMENT`), not `NODE_ENV`.

## Reference data

| Environment variable     | Default      | Purpose                                                     |
| ------------------------ | ------------ | ----------------------------------------------------------- |
| `REFERENCE_DATA_API_URL` | Empty string | Base URL of the commodity reference data API.               |
| `COMMODITIES_PATH`       | Empty string | Path on the reference data API to the commodities endpoint. |

Both must be set to load commodity data from the API. If either is empty, the service uses seeded data only when `ENVIRONMENT` is explicitly set to an approved value; otherwise the load fails at request time. See [Reference data](reference-data.md) for the allowlist.

## Notification submission

The importer declaration and submission routes are available in every
environment without submission-specific settings. The frontend ships the
FISB-67 draft wording and sends version `v1` and statement code
`IMPORT_NOTIFICATION_DECLARATION`, which the backend validates. Update the
version in both services when the declaration wording changes.

The document summary still uses seeded data. Integrate real documents and
obtain Policy and Content approval for the declaration and validation wording
before releasing the journey to real users. Frontend instances must share the
configured session secret so a form rendered by one instance can be submitted
through another.

## Defra ID

`ENVIRONMENT` (`cdpEnvironment`) selects the local defaults and controls access to `/dev/identity` and the [temporary stub role mapping](security.md#authentication). It is not `NODE_ENV`: deployed dev and test instances run with production cookie and cache defaults.

| Environment variable             | Local default                                                                                        | Purpose                                                                                                              |
| -------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `DEFRA_ID_WELL_KNOWN_URL`        | `http://localhost:3007/idphub/b2c/b2c_1a_cui_cpdev_signupsigninsfi/.well-known/openid-configuration` | Discovery document containing the expected issuer and provider endpoints. Its origin is allowed for form navigation. |
| `DEFRA_ID_CLIENT_ID`             | `trade-imports-fish-importer-fe`                                                                     | Client, requested scope and expected access-token audience.                                                          |
| `DEFRA_ID_CLIENT_SECRET`         | Random value per process                                                                             | The local mock token endpoint needs a non-empty value. Use CDP secret management elsewhere.                          |
| `DEFRA_ID_SERVICE_ID`            | `trade-imports-fish-importer-frontend`                                                               | Importer service identifier in the sign-in request.                                                                  |
| `DEFRA_ID_POLICY`                | `b2c_1a_cui_cpdev_signupsigninsfi`                                                                   | Sign-in policy sent as `p`.                                                                                          |
| `DEFRA_ID_REDIRECT_URL`          | `http://localhost:3000/auth/sign-in-oidc`                                                            | Full sign-in callback URL.                                                                                           |
| `DEFRA_ID_SIGN_OUT_REDIRECT_URL` | `http://localhost:3000/auth/sign-out-oidc`                                                           | Full provider sign-out return URL.                                                                                   |
| `DEFRA_ID_REFRESH_TOKENS`        | `true`                                                                                               | Allow renewal during a valid application session.                                                                    |
| `AUTH_SESSION_COOKIE_NAME`       | `trade-imports-fish-importer-fe_auth`                                                                | Importer session reference cookie. Bell uses the same name with the `_oidc` suffix for sign-in state.                |

Outside `local`, the discovery URL, client ID, client secret, service ID and both return URLs default to empty strings and must be configured. The policy, refresh setting and cookie name have the same defaults in all environments. Use HTTPS return URLs for the importer in the target environment. See [Deployment](deployment.md#defra-id-in-dev-and-test).

`DEFRA_ID_STUB_PASSWORD` is required by local Compose only. It sets the stub's `AUTH_PASSWORD`, not the importer's client secret. See [Local development](local-development.md#start-the-importer).

## Sessions and Redis

| Environment variable        | Default                                   | Purpose                                                                            |
| --------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------- |
| `SESSION_CACHE_ENGINE`      | `redis` in production, otherwise `memory` | Cache engine; allowed values are `redis` and `memory`.                             |
| `SESSION_CACHE_NAME`        | `session`                                 | Named Catbox cache and Yar session name.                                           |
| `SESSION_CACHE_TTL`         | `14400000`                                | Cache expiry, four hours.                                                          |
| `SESSION_COOKIE_TTL`        | `14400000`                                | Session cookie expiry, four hours.                                                 |
| `SESSION_COOKIE_PASSWORD`   | Development placeholder in config         | Yar and authentication cookie protection; supply a suitable secret for deployment. |
| `SESSION_COOKIE_SECURE`     | `true` in production, otherwise `false`   | Session cookie secure flag.                                                        |
| `REDIS_HOST`                | `127.0.0.1`                               | Redis host.                                                                        |
| `REDIS_USERNAME`            | Empty string                              | Redis username; credentials are passed when this is nonempty.                      |
| `REDIS_PASSWORD`            | Empty string                              | Redis password.                                                                    |
| `REDIS_KEY_PREFIX`          | `trade-imports-fish-importer-fe:`         | Redis key prefix.                                                                  |
| `USE_SINGLE_INSTANCE_CACHE` | `false` in production, otherwise `true`   | Use a single Redis instance rather than a cluster.                                 |
| `REDIS_TLS`                 | `true` in production, otherwise `false`   | Enable Redis TLS.                                                                  |

`SESSION_CACHE_ENGINE=false` is not a supported value. See [Sessions and caching](sessions-and-caching.md) for cache behavior.
