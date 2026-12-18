# Sessions and caching

The application registers Yar for server-side sessions and names its Catbox cache with the configured session cache name. Blank sessions are not stored, `maxCookieSize` is `0` so session data is always held server-side in the cache (the cookie carries only the session identifier), the cache must be ready before use, and cache and session-cookie expiration are configured separately. The session cookie uses the configured password and secure flag.

## Authentication session

`@hapi/cookie` uses a separate HttpOnly, SameSite=Strict cookie containing only a random session reference. The `auth-sessions` Catbox segment holds the verified Defra ID profile, selected organisation, active roles, importer scope, tokens and expiry times. The [cookie and cache settings](configuration.md#sessions-and-redis) default to four hours. The application session and the access token have separate lifetimes.

Successful sign-in creates a new reference, retires any previous reference presented by the browser and resets Yar. Sign-out drops the cache entry, clears the authentication cookie and resets Yar before storing single-use sign-out state in Yar. The callback consumes this state without needing a live authentication session. Other browsers and [cookie preferences](cookie-consent.md) are independent.

Only routes using session authentication read the authentication cache before cookie validation. A failed cache operation is logged and returns HTTP 503, not a sign-in redirect. A failed read does not clear the cookie. An absent or invalid session redirects protected GETs to sign-in; other protected requests return HTTP 401. The application never replays an interrupted POST.

## Token renewal

When a protected request finds an expired access token in a valid session, [session validation](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/auth/session.js) attempts renewal if `DEFRA_ID_REFRESH_TOKENS` is enabled and a refresh token is available. Requests on the same instance for the same session share an in-flight exchange. The client sends the refresh token, client ID and secret, scope, grant type and redirect URI in a form-encoded POST body to the discovered token endpoint, not in the URL.

The frontend [verifies the new token and rebuilds access](security.md#authentication). It checks the cached session again before replacing it, keeping only the time left on its original lifetime. A changed person, business or permission breaks the link to the previous draft, even if the previous permission is later restored. Losing importer access returns HTTP 403 on importer pages. Failed, unavailable or disabled renewal requires fresh sign-in.

## Cache engines

`SESSION_CACHE_ENGINE` selects `redis` or `memory`. Production defaults to Redis; other environments default to memory. If memory is selected in production, the application logs an error but still creates the memory cache. Memory is process-local and does not share session data between application instances.

Redis uses port 6379 and database 0. `USE_SINGLE_INSTANCE_CACHE` selects a Redis instance or a cluster; TLS, username, password and key prefix are configurable. See [Configuration](configuration.md) for names and defaults.

The [notification journey store](notification-journey.md#draft-session) holds the current draft and used Start IDs separately from Yar and the authentication cache. A `saved-notification-drafts` cache segment tracks persisted references so asynchronous loads and saves do not rewrite the browser session.

The Redis client logs connection and error events. The server configures the cache engine during startup; see [Server startup](server-startup.md).
