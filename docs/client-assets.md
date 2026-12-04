# Client assets

The browser entry point, `src/client/javascripts/application.js`, initializes the cookie-consent client module, the CHED reference module and the GOV.UK Button, Checkboxes, ErrorSummary, Radios and SkipLink components. The cookie behavior is documented in [Cookie consent](cookie-consent.md).

## CHED reference module

[`ched-reference.js`](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/client/javascripts/ched-reference.js) enhances the consignment details page. It does nothing unless the page has an element with `data-module="app-ched-reference"` and a `country-of-export` select.

- On load and on each country change, it shows the CHED container only when the selected option has `data-rest-of-world="true"`, and hides it otherwise.
- Hiding the container keeps the `ched-reference` input value, so switching back to a rest-of-the-world country shows the reference that was typed or saved before. The server discards the value for an EU country.
- When the container is hidden, it removes any server-rendered CHED error: the inline message (`ched-reference-error`), the error styling, the matching `aria-describedby` entry, the linked error summary item and, if the summary becomes empty, the summary and the `Error: ` page-title prefix.

Validation rules for the field are owned by the [Notification journey](notification-journey.md#consignment-details).

## Build

[Vite configuration](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/vite.config.js) builds three entries: `src/client/assets.html`, the application JavaScript and `src/client/stylesheets/application.scss`. Build output goes to `.public`, includes a manifest and source maps, and uses `/public` as the base path. Run `npm run build:frontend` to build the assets.

The asset HTML entry declares GOV.UK Frontend icons and manifests for Vite to emit; those files are referenced directly from templates. The application stylesheet imports GOV.UK Frontend and local styles.

## Serving and resolving asset URLs

In development (except test mode), the router mounts Vite middleware at `/public`. In production and test modes, the static-file plugin serves `.public` under `ASSET_PATH` (default `/public`) and applies a private cache lifetime configured by `STATIC_CACHE_TIMEOUT`.

The template `getAssetPath()` helper returns the source path under the asset prefix outside production. In production, it looks up the path in `.public/.vite/manifest.json`, falling back to the original path if the manifest or entry is missing. The Vite base and development mount are fixed at `/public`; changing `ASSET_PATH` alone does not change them. See [Configuration](configuration.md) for the environment variable defaults and [Views and templates](views-and-templates.md) for template usage.
