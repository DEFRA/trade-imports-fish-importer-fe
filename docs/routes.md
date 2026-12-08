# Routes

The [router plugin](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/plugins/router.js) registers the following routes. Trailing slashes are stripped by the server.

| Method | Path                                                              | Behavior                                                                                                                                                                                                    |
| ------ | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/`                                                               | Renders the fish importer home page.                                                                                                                                                                        |
| GET    | `/about`                                                          | Renders the about page with breadcrumbs.                                                                                                                                                                    |
| GET    | `/notification/guidance`                                          | Renders the "Submit your seafood import notification" guidance page. See [Notification journey](notification-journey.md).                                                                                   |
| GET    | `/health`                                                         | Returns HTTP 200 and `{"message":"success"}`. This checks that the service handles the request; it does not explicitly check external dependencies.                                                         |
| GET    | `/cookies`                                                        | Renders cookie preferences.                                                                                                                                                                                 |
| POST   | `/cookies`                                                        | Saves cookie preferences. See [Cookie consent](cookie-consent.md) for payload and response details.                                                                                                         |
| GET    | `/notification/transport-details`                                 | Renders the transport method radios, preselected from the saved draft. See [Notification journey](notification-journey.md).                                                                                 |
| POST   | `/notification/transport-details`                                 | Validates and saves the transport method, then redirects (303) to `/notification/consignment-details`. See [Notification journey](notification-journey.md).                                                 |
| GET    | `/notification/consignment-details`                               | Renders saved arrival, country of export and CHED details. Back goes to transport details, or to review when opened with `from=review`.                                                                     |
| POST   | `/notification/consignment-details`                               | Validates and PATCHes arrival and export details, then redirects (303) to commodity details, or to review when the fixed review marker is present.                                                          |
| GET    | `/notification/commodity-details`                                 | Requires an active saved draft and renders the [commodity details form](notification-journey.md#loading-the-form).                                                                                          |
| POST   | `/notification/commodity-details`                                 | Checks the active draft ID, then [validates and saves selections](notification-journey.md#validating-and-saving-selections), returning JSON with the next page, or the review page when opened from review. |
| GET    | `/notification/review-extracted-information`                      | Requires a saved draft and renders a page (`?page=N`) of the seeded [document summary](notification-journey.md#review-extracted-information-page).                                                          |
| POST   | `/notification/review-extracted-information`                      | Checks the active draft and redirects importers (303) to `/notification/declaration` without saving or submitting the notification.                                                                         |
| GET    | `/notification/review-extracted-information/documents/{recordId}` | Requires a saved draft and renders a temporary document review placeholder for a known reviewable record.                                                                                                   |

Application routes require the `session` authentication strategy by default. `/health`, `/cookies` (GET and POST) and the static asset routes set `auth: false`, so they are public. Unauthenticated GET requests are redirected to `/auth/sign-in` when test user sign-in is enabled; other requests receive HTTP 401. See [Security](security.md).

Both GET and POST on transport and consignment details check the [notification journey prerequisites and active draft ID](notification-journey.md#route-guarding). A Transport POST without a draft uses form validation to distinguish the expired-session response from a redirect to guidance; neither path saves anything.

The router registers these submission routes in every environment:

| Method | Path                                     | Behavior                                                                               |
| ------ | ---------------------------------------- | -------------------------------------------------------------------------------------- |
| GET    | `/notification/declaration`              | Displays the declaration after the active draft has continued from Extraction Summary. |
| POST   | `/notification/declaration`              | Validates consent and submits the version covered by the form.                         |
| GET    | `/notification/confirmation/{journeyId}` | Displays the FIS reference for the active submitted notification, otherwise 404.       |

These routes are importer-only and described in [Notification journey](notification-journey.md#declaration-and-confirmation).

When `TEST_USER_SIGN_IN_ENABLED` is true, the router also registers the [test user auth routes](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/auth/index.js):

| Method | Path             | Behavior                                                                                                                                                                                 |
| ------ | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/auth/sign-in`  | Renders the test user selection form (optional session). The `returnTo` query defaults to `/`, is limited to 2,000 characters and must pass the safe-redirect check, otherwise HTTP 400. |
| POST   | `/auth/sign-in`  | Validates the selected `testUserId`, creates a new session and redirects (303) to `returnTo`. An unknown or empty selection re-renders the form with HTTP 400.                           |
| POST   | `/auth/sign-out` | Requires a session; drops it, clears the cookie and redirects (303) to `/`.                                                                                                              |
| GET    | `/dev/identity`  | Requires a session; shows the signed-in test identity.                                                                                                                                   |

Responses from these routes send `Cache-Control: no-store`. In development mode the Vite `/public` mount is also exempted from authentication so the sign-in page can load assets.

The [home template](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/home/index.njk) displays an import-notification introduction and an empty imports message. Its "Create a new import notification" start button links to `/notification/guidance`. The notification journey continues through transport details and consignment details, then redirects to `/notification/commodity-details`. Back links normally return to the preceding journey page; Consignment details opened from review links back to review.

In production and test modes, the [static file plugin](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/plugins/serve-static-files.js) serves GET requests under the configured asset path from `.public`, with private caching, and responds to `GET /favicon.ico` with 204. In other modes the router mounts Vite middleware at `/public` instead. See [Client assets](client-assets.md).

Route behavior is covered by the [home](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/home/controller.test.js), [guidance](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/guidance/controller.test.js), [transport](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/transport-details/controller.test.js), [consignment](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/consignment-details/controller.test.js), [commodity](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/commodity-details/controller.test.js), [about](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/about/controller.test.js), [health](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/health/controller.test.js) and [cookie](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/cookies/controller.test.js) tests.
