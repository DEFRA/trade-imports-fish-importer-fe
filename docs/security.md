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

When `cdpEnvironment` is `local`, the supporting documents GET, POST and Remove routes, which can all render the upload form, also allow forms to submit to the origin configured in `CDP_UPLOADER_URL` (only when it parses as an HTTP(S) URL without a username or password; otherwise `form-action` stays `'self'`), so the browser can post files to the local uploader. In deployed environments the browser posts to the relative `/upload-and-scan/{uploadId}` path on the service's own hostname, which CDP routes to the uploader, so `form-action` stays `'self'`. The form policy is unchanged on other routes.

## CSRF

The application registers `@hapi/crumb` for CSRF protection. Cookie preferences,
test user sign-in and sign-out require valid crumb tokens. The asynchronous
cookie preference request sends the token in the JSON body. The crumb cookie's
secure flag is enabled in production. See [Cookie consent](cookie-consent.md)
for the cookie preference form and request behavior.

## Authentication

Application routes require a server-side session by default. The current test
identity provider is an explicitly enabled, non-production alternative, not real
identity verification or DEFRA SSO. Enabling it when `ENVIRONMENT` is not
`local`, `dev` or `test` rejects startup (`ENVIRONMENT` defaults to `local` when
unset). Disabling it does not make protected application routes public.

The browser selects an allowlisted test user ID; names and organisation details
are resolved from validated server-only JSON, not trusted from browser fields.
The HttpOnly, SameSite=Strict authentication cookie contains only a random
reference; the identity is held in the existing memory/Redis cache. Sign-in
renews the reference and sign-out invalidates it. Removed users or changed
organisation assignments invalidate affected sessions without a Redis-wide flush.

The unlinked `/dev/identity` page requires authentication, is non-cacheable and
only exists when test user sign-in is enabled in an allowed environment. It is
the current sign-out location; no header control is added. Future backend calls
must use organisation context from `request.auth.credentials`, with a separately
agreed backend authentication and authorisation contract. An organisation ID
alone is not proof of authority.

## Cookies and redirects

The session cookie's secure setting defaults to production-only; its password and TTL are configurable. The analytics preference cookie is secure in production. Cookie consent is not included in cached view responses: the consent plugin sets `Cache-Control: no-store`.

Cookie preferences and sign-in use a shared internal-redirect guard. A return
path must begin with `/`, must not begin with `//`, and must not contain
backslashes or control characters. Invalid sign-in destinations return HTTP 400;
invalid cookie preference destinations redirect to the local preferences page.
