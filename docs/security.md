# Security

The server configures Hapi route security with HSTS for one year, including subdomains but without preload, XSS protection, content-type sniffing protection and frame protection.

## Dependency audit

`npm run security-audit` runs `npm audit --json` through
[`scripts/security-audit.js`](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/scripts/security-audit.js). The pull request
workflow and pre-commit validation use the same command. It fails for critical
advisories unless their exact URL is allowlisted. It also fails if the audit
cannot be completed (npm cannot start, is stopped by a signal, overflows its output buffer
or exits with a status other than 0, no findings, or 1, findings reported) or the report is incomplete
or unexpected, for example a missing report, missing or invalid summary counts, summary counts that do not
match the listed vulnerabilities, a reference to a package that is not in the
report, a malformed package entry or advisory (an unrecognised severity, an empty `via` list or
an advisory URL that is not an absolute HTTP(S) URL), or a critical finding that does not lead to a critical advisory. High and moderate
findings do not block this critical-level check. Blocking problems are printed
under `Critical vulnerabilities found:` and set a non-zero exit code. When npm
exits non-zero because it found vulnerabilities, the script still reads the
report from its output.

The only temporary exception is
[GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)
for cross-spawn. Remove the entry when cross-spawn is updated normally after the
seven-day `min-release-age` window, expected around 5 December 2026. The exception
does not expire automatically. The lockfile and `.npmrc` rule are unchanged.

The final production Docker stage installs dependencies with
`npm ci --omit=dev`, so development dependencies are not installed in the
runtime image. The exception allows the audit to pass; it does not fix the
vulnerable versions.

## Content security policy

The application registers Blankie with generated nonces for inline scripts. The policy defaults resources to the same origin; allows connections to Google Analytics and Tag Manager origins; restricts images, media, fonts, forms and manifests; sets `object-src` to `none`; and sets `frame-ancestors` to `none`. The exact directives are maintained in the [CSP plugin](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/plugins/content-security-policy.js).

`form-action` allows only the importer itself and the origin of `DEFRA_ID_WELL_KNOWN_URL` (`http://localhost:3007` locally). This permits the sign-out form's redirect to Defra ID without adding the provider to other directives.

## CSRF

The application registers `@hapi/crumb` for CSRF protection. Cookie preferences,
notification forms and sign-out require valid crumb tokens. The asynchronous
cookie preference request sends the token in the JSON body. The crumb cookie's
secure flag is enabled in production. See [Cookie consent](cookie-consent.md)
for the cookie preference form and request behavior.

## Authentication

The [authentication plugin](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/plugins/authentication.js) uses Bell for Defra ID sign-in and Cookie for the [server-side session](sessions-and-caching.md). Bell stores the original query and sign-in state in a protected temporary cookie. The callback requires a code and matching state. Only the original safe return path is used. Failed sign-in offers a fresh attempt, not a replay of the callback.

At sign-in and renewal the same [credential builder](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/auth/credentials.js) checks the access token's RS256 signature against the discovered signing key, the discovered issuer, the importer client ID as audience and the token expiry. The profile uses `contactId` as the user identifier. `currentRelationshipId` must exactly match the first field of one relationship with a business name. That relationship supplies the selected organisation ID and name; the SBI and browser fields do not. Missing or ambiguous selection grants no access.

**Temporary FISB-260 rule:** only in `local`, `dev` and `test`, both the discovery origin and verified issuer origin must match that environment's Trade Imports stub. A complete `organisationId:Notifier:3` entry for the selected organisation grants the internal `importer` role and scope. `3` is the active status used by the stub. Inactive, malformed and other-business roles do not qualify. `Notifier` never grants `importer-agent`. No production mapping is enabled.

Home, About and all notification routes require importer scope. A signed-in person without it receives HTTP 403, not another sign-in redirect. In local, dev and test they can still visit `/dev/identity` to see their profile and original active roles for the selected organisation and sign out. Neither tokens nor session identifiers are included in the profile display. See [Routes](routes.md#defra-id-routes).

Sign-out clears the local session before redirecting through Defra ID with the ID-token hint. Its return must carry matching single-use state held separately from the retired authentication session. GET cannot initiate sign-out.

The frontend sends the selected organisation as `organisationId` in the [notification request body](notification-journey.md#notification-api-client). It forwards neither a JWT nor an organisation `Authorization` header. Ownership data is not evidence of permission. See [production rollout requirements](deployment.md#before-production-rollout).

## Cookies and redirects

The session cookie's secure setting defaults to production-only; its password and TTL are configurable. The analytics preference cookie is secure in production. Cookie consent is not included in cached view responses: the consent plugin sets `Cache-Control: no-store`.

Cookie preferences and sign-in use a shared internal-redirect guard. A return
path must begin with `/`, must not begin with `//`, and must not contain
backslashes or control characters. Invalid sign-in destinations return HTTP 400;
invalid cookie preference destinations redirect to the local preferences page.
