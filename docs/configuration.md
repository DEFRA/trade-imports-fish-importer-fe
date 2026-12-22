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

## CDP Uploader

| Variable                         | Default                                | Purpose                                                                                                                                                                                                                                       |
| -------------------------------- | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CDP_UPLOADER_URL`               | Empty string                           | Base URL of the CDP Uploader. Required; initiating an upload throws if it is empty.                                                                                                                                                           |
| `CDP_DOCUMENTS_BUCKET`           | Empty string                           | S3 bucket passed to the uploader. Required when `ENVIRONMENT` is not `local`.                                                                                                                                                                 |
| `CDP_UPLOADER_MAX_FILE_SIZE`     | `10000000`                             | Maximum supporting document size in bytes; also displayed on the upload page. Keep it at or below CDP Uploader's own `MAX_FILE_SIZE` (100MB by default); a larger file is otherwise rejected at CDP's limit while the reason states this one. |
| `CDP_UPLOADER_MIME_TYPES`        | `application/pdf,image/jpeg,image/png` | Comma-separated supported upload types. Change this to a non-empty subset of the default list to restrict uploads. The uploader, file selector, guidance and rejection messages use the same list.                                            |
| `UPLOAD_MAX_FILES_PER_SELECTION` | `20`                                   | Maximum number of supporting documents in one selection, displayed on the upload page. With JavaScript, larger selections are rejected before upload.                                                                                         |

See the [supporting documents page](notification-journey.md#supporting-documents-page) for how these are used.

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

## Authentication

| Environment variable             | Default                                    | Purpose                                               |
| -------------------------------- | ------------------------------------------ | ----------------------------------------------------- |
| `DEFRA_ID_WELL_KNOWN_URL`        | Defra ID stub                              | OIDC discovery document.                              |
| `DEFRA_ID_CLIENT_ID`             | `test-client-id`                           | Client ID, also the expected token audience.          |
| `DEFRA_ID_CLIENT_SECRET`         | `test-secret`                              | Client secret.                                        |
| `DEFRA_ID_SERVICE_ID`            | `trade-imports-fish-inspection-frontend`   | Service ID sent to Defra ID.                          |
| `DEFRA_ID_POLICY`                | `b2c_1a_cui_cpdev_signupsigninsfi`         | Sign-in policy.                                       |
| `DEFRA_ID_REDIRECT_URL`          | `http://localhost:3000/auth/sign-in-oidc`  | Callback after sign-in.                               |
| `DEFRA_ID_SIGN_OUT_REDIRECT_URL` | `http://localhost:3000/auth/sign-out-oidc` | Callback after sign-out.                              |
| `DEFRA_ID_REFRESH_TOKENS`        | `true`                                     | Refresh expired tokens instead of ending the session. |
| `AUTH_SESSION_COOKIE_NAME`       | `sid`                                      | Auth session cookie name.                             |

Sessions are stored in the server-side cache; see
[Sessions and caching](sessions-and-caching.md).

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
