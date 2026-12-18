# Deployment

## Container image

The [Dockerfile](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/Dockerfile) defines development and production build stages. The production stage copies the application source and built `.public` assets from the build stage, installs production dependencies with `npm ci --omit=dev`, and starts Node with `node src`.

## Publishing

The [Publish workflow](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/.github/workflows/publish.yml) runs on pushes to `main` and manual dispatch. The workflow's job conditions and publish settings script determine whether a run proceeds and its release versioning. It builds frontend assets, runs tests and invokes the CDP build action to build and publish.

The [Publish Hot Fix workflow](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/.github/workflows/publish-hotfix.yml) is manually dispatched. It builds the frontend, runs formatting, lint and tests, then invokes the CDP hotfix build action. Image publishing details are handled by those external CDP actions.

Pull requests to `main` run security audit, frontend build, formatting, lint, tests and a Docker image build in the [pull request workflow](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/.github/workflows/check-pull-request.yml).

## Defra ID in dev and test

Deploy the importer frontend, not the [local Compose service](local-development.md#start-the-importer). For each of dev and test:

1. Check the hosted Trade Imports stub is running `0.34.0` or a later release containing the audience fix. Confirm both Alder Foods and Birch Foods have active `Notifier` roles for the importer client. A published image or a passing health check does not confirm either condition.
2. Confirm the importer client ID, service ID, policy and renewal setting. Raise a separate configuration PR for [dev](https://github.com/DEFRA/cdp-app-config/blob/main/services/trade-imports-fish-importer-fe/dev/trade-imports-fish-importer-fe.env) and [test](https://github.com/DEFRA/cdp-app-config/blob/main/services/trade-imports-fish-importer-fe/test/trade-imports-fish-importer-fe.env). Replace `TEST_USER_SIGN_IN_ENABLED` with the [Defra ID settings](configuration.md#defra-id). Preserve the uploader and documents settings. Do not edit shared defaults, inspection or production.
3. Use `https://trade-imports-defra-id-stub.{environment}.cdp-int.defra.cloud/idphub/b2c/b2c_1a_cui_cpdev_signupsigninsfi/.well-known/openid-configuration` for discovery, replacing `{environment}` with `dev` or `test`. Set both `/auth/sign-in-oidc` and `/auth/sign-out-oidc` return URLs to the full HTTPS address of the importer in that same environment. Keep secure cookies enabled.
4. Supply `DEFRA_ID_CLIENT_SECRET` and `SESSION_COOKIE_PASSWORD` through CDP secret management, never Git or the image. All importer instances in an environment must share the cookie password.
5. Coordinate the configuration merge with [publication](#publishing) of the importer. Select the intended image and deploy or redeploy via the CDP Portal. Merging [configuration](https://github.com/DEFRA/cdp-app-config#updating-service-configuration) does not update running instances.

Repeat the [browser checks](local-development.md#check-sign-in-and-sign-out) with each environment's own URLs. Verify both callbacks return to that importer, both businesses can sign in and the previous account cannot silently resume after sign-out. Record the environment, image versions, configuration revision, role mapping and outcomes without credentials, tokens or personal data. Both dev and test need evidence before closing FISB-260. If the audience is wrong, check the stub version and importer client ID rather than weakening verification.

## Notification API release dependency

The [notification API contract](notification-journey.md#notification-api-client) requires nested transport creation, GET, PATCH for transport, arrival, export and commodity details, versioned drafts and the submit endpoint. The `0.13.0` fish API supports this journey. Older images can accept saves but omit the `concurrencyToken` needed for declaration. There is no legacy compatibility path. Include this dependency in the frontend PR description; release coordination is a separate team decision.

## Before production rollout

Confirm the provider's role, active status, organisation identifiers, issuer, audience and callbacks. Replace the [temporary stub mapping](security.md#authentication) and deliver a user-facing sign-out control. `/dev/identity` is not a production alternative. Independent backend verification of the token, permission and notification owner is separate work. Review how users will reopen saved drafts if the dashboard is not available.

## Documentation publishing

The documentation workflow in `.github/workflows/build-docs.yml` builds the MkDocs site in strict mode on relevant pull requests and pushes to `main`. For non-pull-request events it deploys the built site to GitHub Pages.
