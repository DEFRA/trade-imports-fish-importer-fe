# Server startup

The application entry point, [`src/index.js`](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/index.js), awaits `startServer()`. The helper creates the server, starts it, logs that it is listening and returns the Hapi server instance. The host defaults to `0.0.0.0` and the port to `3000`; see [Configuration](configuration.md).

`createServer()` in [`src/server/server.js`](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/server.js) creates Hapi with trailing-slash normalization, request validation configured to report all validation errors, `.public` as the static file root, and the configured session-cache engine.

The plugin registration sequence is request logger, tracing, CDP metrics, secure context, pulse, content security policy, session cache, authentication, Nunjucks/Vision, Scooter, CSRF, cookie consent and the router. After registration, `server.app.savedNotificationDrafts` is created as the `saved-notification-drafts` cache segment on the session cache. `server.app.supportingDocumentUploads` and `server.app.notificationJourneyStore` use the session-cache engine's Redis client for atomic upload updates and journey starts, or in-process maps when the cache is in memory. All use the session cache TTL (see [Sessions and caching](sessions-and-caching.md)). A final `onPreResponse` extension handles Boom errors. See [Logging and observability](logging-and-observability.md), [Security](security.md) and [Sessions and caching](sessions-and-caching.md) for those responsibilities.

Authentication registers the default session strategy before application routes,
then the Defra ID (Bell) strategy. It reads the Defra ID OIDC discovery document during
startup, so startup fails if `DEFRA_ID_WELL_KNOWN_URL` cannot be reached.

If an unhandled promise rejection occurs, the entry point logs the rejection and sets `process.exitCode` to `1`.
