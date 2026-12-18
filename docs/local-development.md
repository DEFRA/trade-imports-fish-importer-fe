# Local development

Use Node.js 24 or later and Docker Compose. The [Compose file](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/compose.yml) runs only the Trade Imports Defra ID stub. The importer runs on your computer so Nodemon can restart the server and Vite can serve edited assets without a container rebuild.

## Start the importer

Set `DEFRA_ID_STUB_PASSWORD` in your shell or the ignored `.env` file in the repository root. Choose a disposable local password, not a real account password. Compose passes it to the stub as `AUTH_PASSWORD`. The stub can pass its health check without a usable password but cannot authenticate the test accounts. Do not commit or record it.

From the repository root:

```bash
npm install
docker compose up -d --wait
npm run dev
```

Start the stub first: the importer loads its discovery document at startup. `npm run dev` and `npm run dev:debug` use `ENVIRONMENT=local` and `NODE_ENV=development`, loading `.env` if present. Use `localhost` for both services. The [configuration](configuration.md#defra-id) defaults require no other local credentials.

The stub image is `defradigital/trade-imports-defra-id-stub:0.34.0`. It uses `ENVIRONMENT=local`, `SECURE_COOKIE=false` and `AUTH_MODE=mock`. Mock mode selects the stub's test accounts, not a sign-in bypass in the importer. `WELL_KNOWN_API_HOST_OVERRIDE=http://localhost:3007` keeps issuer, token and key URLs reachable by Node. Leave `WELL_KNOWN_HOST_OVERRIDE` unset so the browser uses the same origin.

## Check sign-in and sign-out

1. Open [notification guidance](http://localhost:3000/notification/guidance?from=home). Sign in at `http://localhost:3007` using the team's Alder Foods or Birch Foods stub account and your local password. Check you return to guidance on port 3000 with `?from=home`.
2. Visit [Your Defra ID details](http://localhost:3000/dev/identity). Check the selected business and active `Notifier` role. The [temporary mapping](security.md#authentication) grants direct importer access, not agent access.
3. Select **Sign out**. Verify navigation through the stub and back to `/auth/sign-out-oidc` on the importer, then `/`. Opening guidance again in the same browser must require a fresh sign-in, not silently resume the previous account.
4. Repeat for the other business. An inspector should receive HTTP 403 on guidance but still be able to check their identity and sign out.

The local cache is in memory. Restarting Node loses importer sessions; the stub may still have a session until you explicitly sign out. Cookie preferences are separate.

## Complete a notification

Sign-in and guidance do not need Redis or the notification API. The first Transport details GET reads the API, so start the [fish backend and its data services](https://github.com/DEFRA/trade-imports-fish-be#docker-compose) separately before selecting **Start now**. The default API address is `http://localhost:8085`. Use a [compatible release](deployment.md#notification-api-release-dependency): an older image can accept saves but fail at declaration if it does not return a draft version.

Save transport, consignment and commodity details, continue from review, accept the declaration and check the confirmation reference. Signing out or starting another session leaves saved records intact but there is no UI for reopening an earlier draft. See [Notification journey](notification-journey.md#draft-session).

Stop the importer with Ctrl+C. Run `docker compose down` with the local password variable still set to stop the stub.

## Development commands

Vitest mocks Defra ID discovery and does not require the stub. Stop the dev server before running the whole suite: the static file test starts a server on the configured port.

| Command                  | Purpose                                                                    |
| ------------------------ | -------------------------------------------------------------------------- |
| `npm run dev:debug`      | Start Nodemon with the debugger paused on startup.                         |
| `npm run build:frontend` | Build Vite assets into `.public`.                                          |
| `npm start`              | Build frontend assets via `prestart`, then run with `NODE_ENV=production`. |
| `npm test`               | Run Vitest with coverage and `TZ=UTC`.                                     |
| `npm run lint`           | Run JavaScript and SCSS linters.                                           |
| `npm run format:check`   | Check formatting.                                                          |

Production defaults use a Redis cluster, TLS and secure session cookies. For local production-mode testing, configure a suitable Redis instance and cookie settings, or explicitly select memory for a single local process. Memory is not appropriate for a shared production deployment; see [Sessions and caching](sessions-and-caching.md). For container and release workflows, see [Deployment](deployment.md).

## Git hooks

The repository uses native Git hooks from `.githooks`. The `prepare` script in `package.json` runs `git config core.hooksPath .githooks` during `npm install`; outside a Git repository it exits without failing the install.

The `pre-commit` hook runs `scripts/update-docs.sh` and then `npm run git:pre-commit-hook` (security audit, format check, lint and tests). When non-documentation changes are staged, `update-docs.sh` requires the Copilot CLI (`copilot`) and one of `COPILOT_GITHUB_TOKEN`, `GH_TOKEN` or `GITHUB_TOKEN`, and refuses to run while tracked files have unstaged changes.

## Documentation site

`mkdocs.yml` configures the MkDocs Material site and `docs/` supplies its pages. The documentation workflow in `.github/workflows/build-docs.yml` installs `mkdocs-material==9.8.1` and runs `mkdocs build --strict`; it builds on relevant pull requests and deploys for non-pull-request runs. See [Deployment](deployment.md).
