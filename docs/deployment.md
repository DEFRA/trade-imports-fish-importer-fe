# Deployment

## Container image

The [Dockerfile](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/Dockerfile) defines development and production build stages. The production stage copies the application source and built `.public` assets from the build stage, installs production dependencies with `npm ci --omit=dev`, and starts Node with `node src`.

## Publishing

The [Publish workflow](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/.github/workflows/publish.yml) runs on pushes to `main` and manual dispatch. The workflow's job conditions and publish settings script determine whether a run proceeds and its release versioning. It builds frontend assets, runs tests and invokes the CDP build action to build and publish.

The [Publish Hot Fix workflow](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/.github/workflows/publish-hotfix.yml) is manually dispatched. It builds the frontend, runs formatting, lint and tests, then invokes the CDP hotfix build action. Image publishing details are handled by those external CDP actions.

Pull requests to `main` run security audit, frontend build, formatting, lint, tests and a Docker image build in the [pull request workflow](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/.github/workflows/check-pull-request.yml).

## Notification API release dependency

Deploy compatible frontend and backend versions together. `GET /notifications/{id}` requires `X-Organisation-Id`; receipt reads also filter on `status=SUBMITTED`. The supporting documents GET uses the `organisationId` query parameter instead. The frontend sends `importer.name` and `importer.email` for a direct submission or `agentName` and `agentEmail` for an agent submission. Older receipts omit the email when it was not saved; they never substitute the viewer's contact.

The draft creation and PATCH contracts remain in force; see the [notification API contract](notification-journey.md#notification-api-client). The [supporting documents step](notification-journey.md#supporting-documents-page) also requires upload session registration and document set creation. There is no legacy compatibility path. Include this dependency in the frontend PR description when creating a PR.

## Local Compose environment

Run the local services with:

```bash
docker compose up --build -d
```

The [Compose file](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/compose.yml) defines the frontend, Redis, MongoDB and Floci. The frontend uses Redis as a single instance without TLS. A backend service is present only as a commented example; the MongoDB and Floci initialization scripts contain examples rather than active database seed or cloud-resource setup.

## Documentation publishing

The documentation workflow in `.github/workflows/build-docs.yml` builds the MkDocs site in strict mode on relevant pull requests and pushes to `main`. For non-pull-request events it deploys the built site to GitHub Pages.
