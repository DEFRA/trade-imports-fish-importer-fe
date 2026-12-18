# Server startup

The application entry point, [`src/index.js`](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/index.js), awaits `startServer()`. The helper creates the server, starts it, logs that it is listening and returns the Hapi server instance. The host defaults to `0.0.0.0` and the port to `3000`; see [Configuration](configuration.md).

`createServer()` in [`src/server/server.js`](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/server.js) creates Hapi with trailing-slash normalization, request validation configured to report all validation errors, `.public` as the static file root, and the configured session-cache engine.

The plugin registration sequence is request logger, tracing, CDP metrics, secure context, pulse, content security policy, session cache, authentication, Nunjucks/Vision, Scooter, CSRF, cookie consent and the router. After registration, `server.app.savedNotificationDrafts` is created as a `saved-notification-drafts` cache segment on the session cache, and `server.app.notificationJourneyStore` uses the session-cache engine for atomic journey starts. Both use the session cache TTL (see [Sessions and caching](sessions-and-caching.md)). A final `onPreResponse` extension handles Boom errors. See [Logging and observability](logging-and-observability.md), [Security](security.md) and [Sessions and caching](sessions-and-caching.md) for those responsibilities.

The [authentication plugin](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/plugins/authentication.js) registers Cookie and Bell before the router. It loads the [Defra ID discovery document](configuration.md#defra-id) at startup with a 3-second timeout. The server requires a successful response and parseable URLs for the issuer, authorisation, token, signing keys and end-session endpoints. If discovery fails, startup fails; there is no local sign-in fallback. Start the [local stub](local-development.md#start-the-importer) first.

Bell handles the provider exchange. The default `session` strategy requires the `importer` scope. The plugin creates the `auth-sessions` cache segment and loads sessions before cookie validation so a cache outage can return HTTP 503 instead of redirecting to sign-in. See [Routes](routes.md) for public and signed-in-only exceptions.

If an unhandled promise rejection occurs, the entry point logs the rejection and sets `process.exitCode` to `1`.
