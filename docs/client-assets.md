# Client assets

The browser entry point, `src/client/javascripts/application.js`, initializes the cookie-consent client module, the CHED reference module, the [commodity details module](#commodity-details-module), the [upload documents module](#upload-documents-module) and the GOV.UK Button, Checkboxes, ErrorSummary, FileUpload, Radios and SkipLink components. The cookie behavior is documented in [Cookie consent](cookie-consent.md).

## CHED reference module

[`ched-reference.js`](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/client/javascripts/ched-reference.js) enhances the consignment details page. It does nothing unless the page has an element with `data-module="app-ched-reference"` and a `country-of-export` select.

- On load and on each country change, it shows the CHED container only when the selected option has `data-rest-of-world="true"`, and hides it otherwise.
- Hiding the container keeps the `ched-reference` input value, so switching back to a rest-of-the-world country shows the reference that was typed or saved before. The server discards the value for an EU country.
- When the container is hidden, it removes any server-rendered CHED error: the inline message (`ched-reference-error`), the error styling, the matching `aria-describedby` entry, the linked error summary item and, if the summary becomes empty, the summary and the `Error: ` page-title prefix.

Validation rules for the field are owned by the [Notification journey](notification-journey.md#consignment-details).

## Commodity details module

`src/client/javascripts/commodity-details/index.js` runs only on a page with a form marked `data-commodity-form`. It reads reference data and saved commodities from the form's `data-reference` and `data-saved` attributes. It renders one table row per saved species and hides the "Commodities added so far" table when there are no rows. The form in `src/server/routes/notification/commodity-details/index.njk` requires JavaScript to select a species, add rows and populate the submitted `commodities` field.

### Selecting and adding rows

- The commodity dropdown sorts options by code and matches the typed text anywhere in the code or short name, ignoring case and surrounding whitespace. The short name is the reference name with quoted passages removed and text from the first opening parenthesis omitted. Typing a code does not select it: the importer must choose an option. Editing the commodity input clears the current commodity and species selections. The list opens when the input receives focus or the toggle button is clicked, and shows "No results found" when nothing matches.
- The species dropdown lists only the selected commodity's species by common name, or "Select a commodity first" if there are none. Typing a prefix highlights the first matching common name, ignoring case; a pause of more than one second starts a new search.
- In the commodity dropdown, the arrow keys move the highlight and Enter selects the highlighted option. Filtering clears the highlight and removes the `aria-activedescendant` reference until the user highlights a new option. In the species dropdown, the arrow keys and Home or End move the highlight (Up arrow with no highlight goes to the last option); Enter or Space opens the list or selects the highlighted option. Leaving the species control also selects a highlighted option. Escape closes either list.
- Adding and removing rows changes only the table until the importer saves. "Add commodity" requires a selected commodity and species and a finite weight greater than zero, entered as digits with an optional decimal point and digits after it (for example, `2.5`). It checks the original weight text and rejects it with "Enter a weight with fewer digits" if sending it as a JSON number would change its decimal value. It rejects a repeated commodity and species code pair, ignoring case and surrounding whitespace. A successful Add clears the entry fields. Removing a row moves focus to the next Remove button, the previous one if the removed row was last, or the commodity input if no rows remain.

### Submitting rows

"Save and continue" requires at least one added row, no unfinished entry in the fields, and an exact total weight that can be sent as a JSON number for each commodity. The script groups rows by commodity code, ignoring case and surrounding whitespace, and sets each group's `totalNetWeightKg` to the exact decimal sum of its species weights, calculated by `sumSpeciesWeights()` in `src/common/commodity-weights.js` (shared with the server validation). If a total would overflow or lose precision when sent, the form shows a weight error without submitting. It serializes valid groups as JSON in the `commodities` field and sends a URL-encoded POST with `crumb` and `journeyId`, requesting JSON. While the request is pending, the controls are disabled and repeat submissions are ignored. The controls' previous disabled states are restored when the request finishes.

After a confirmed save, the server redirects to `/notification/upload-documents`. The browser navigates to the redirect destination instead of parsing JSON. A failed save keeps the rows and displays the response's `message` in the error summary, or "We could not confirm that your commodity details were saved. Try again later." if no message is provided or the request or JSON parsing fails.

The script focuses the error summary and adds `Error:` to the page title when it displays errors. Each invalid control is marked and linked via `aria-describedby` to its own inline error message, which appears immediately below its field label and matches its entry in the error summary. Clearing the errors removes the title prefix.

See the [notification journey](notification-journey.md#validating-and-saving-selections) for server validation and save responses. The client modules and their matching tests are in `src/client/javascripts/commodity-details/`. `application.js` imports and calls `initCommodityDetails()` from `index.js`. `commodity-picker.js` and `species-picker.js` handle selection and keyboard interaction, `dom.js` provides shared element and listbox helpers, `rows.js` validates and groups the entries, `errors.js` displays validation and save errors, and `submit.js` sends the request. Shared DOM fixtures for the tests are in `test-helpers/commodity-details-dom.js`. `index.test.js` covers the wiring between them, including repeat-submit prevention.

## Upload documents module

[`upload-documents.js`](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/client/javascripts/upload-documents.js) exports `initUploadDocuments()`, called from `application.js`. When the upload form, file table, preview template and `requestSubmit()` are all available, the module hides the "Upload documents" button. As soon as files are selected or dropped, it adds a row per file to the table with an "Uploading" tag and the current UK date and time, announces "1 file is uploading." or "N files are uploading." in a status region, submits the form to CDP Uploader with `requestSubmit()` and then disables the file input so a second selection cannot replace the submitted files. Without JavaScript, users select files and choose "Upload documents".

For each pending batch, the module checks `GET /notification/upload-documents/status/{uploadId}?journeyId=…`, waiting 3 seconds between checks, up to 20 times per page display. On a status change or 404 it fetches the server-rendered page, checks the draft ID and replaces the results and error summary without navigating or replacing the file selector. The refresh request does not use the HTTP cache and fails on redirects. When an error summary is present, the page title is also updated. If focus was on a button in a replaced Remove form, it moves to the matching form's button, or to the "Uploaded documents" heading if that form no longer exists. A live region announces the count or error. Polling continues for remaining batches. Failed checks are retried; if polling stops without an update, the page asks the user to reload, except when only fully removed batches (marked `data-upload-removed`) are still being checked. See the [supporting documents page](notification-journey.md#supporting-documents-page) for the server behavior.

## Build

[Vite configuration](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/vite.config.js) builds three entries: `src/client/assets.html`, the application JavaScript and `src/client/stylesheets/application.scss`. Build output goes to `.public`, includes a manifest and source maps, and uses `/public` as the base path. Run `npm run build:frontend` to build the assets.

The asset HTML entry declares GOV.UK Frontend icons and manifests for Vite to emit; those files are referenced directly from templates. The application stylesheet imports GOV.UK Frontend and local styles, including `src/client/stylesheets/_commodity-details.scss`. That partial styles the commodity and species dropdowns (`app-commodity-dropdown*`, `app-commodity-option`, `app-commodity-species`), the Remove button (`app-remove-commodity`) and, from the tablet breakpoint, the species and weight column widths.

The supporting documents table starts in selection order. With JavaScript, the Document name, Status and Date uploaded headers become buttons. The first activation sorts ascending and subsequent activations reverse direction. Dates use the full UTC timestamp, not the UK display string; missing dates sort last. Ties retain selection order. The active header exposes `aria-sort`, and the sort is reapplied after a status update. The `src/client/stylesheets/_upload-documents.scss` partial styles the table, sort controls and Remove buttons.

## Serving and resolving asset URLs

In development (except test mode), the router mounts Vite middleware at `/public`. In production and test modes, the static-file plugin serves `.public` under `ASSET_PATH` (default `/public`) and applies a private cache lifetime configured by `STATIC_CACHE_TIMEOUT`.

The template `getAssetPath()` helper returns the source path under the asset prefix outside production. In production, it looks up the path in `.public/.vite/manifest.json`, falling back to the original path if the manifest or entry is missing. The Vite base and development mount are fixed at `/public`; changing `ASSET_PATH` alone does not change them. See [Configuration](configuration.md) for the environment variable defaults and [Views and templates](views-and-templates.md) for template usage.
