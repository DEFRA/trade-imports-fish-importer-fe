# Notification journey

The [router plugin](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/plugins/router.js) registers guidance, transport details, consignment details, commodity details, review extracted information, declaration and confirmation. Their code lives under [`src/server/routes/notification`](https://github.com/DEFRA/trade-imports-fish-importer-fe/tree/main/src/server/routes/notification).

The forward journey is guidance -> transport details -> consignment details -> commodity details -> review extracted information. Back links normally follow the reverse order, with guidance returning to the home page. The review extracted information page is available at `/notification/review-extracted-information` after a notification has been started and saved; it currently shows seeded document-summary data. After a confirmed save, the commodity details page sends the browser on to it. The destination is a temporary value (`commodityDetailsNextPageUrl`) that is meant to change to `/notification/upload-documents` once that page exists.

The document summary uses a full-width table with wrapping filenames rather than truncated names. On narrow screens, its labelled, keyboard-focusable region allows horizontal scrolling without widening the whole page.

## Route guarding

Transport, consignment, commodity, review extracted information, declaration and confirmation routes use the shared [notification journey guard](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/guard.js) through Hapi's route-level `onPostAuth` extension. It runs on GET and POST after session loading, authentication and CSRF checks, but before form validation and the page handler.

The guard factory accepts these options, all defaulting to `false`:

- `requiresTransport`: load the saved notification and redirect with 303 to transport details if none exists (used by consignment and review extracted information routes).
- `requiresConsignment`: require a saved notification as above, and redirect with 303 to consignment details if the saved consignment details are incomplete (used by commodity details GET and POST).
- `validateWithoutDraft`: continue without an active draft so the route can validate the form itself (used by Transport POST).
- `readSaved`: load the saved notification into `request.app.notification` if one exists. Transport GET and POST use it.
- `allowSubmitted`: let a submitted notification through instead of redirecting with 303 to `/notification/confirmation/{id}`. The confirmation route sets it with `readSaved`; the declaration routes use the guard without these options and load the notification themselves, allowing submitted ones.

A submitted notification is loaded as read-only so editable routes can redirect it to confirmation.

- Without a notification started for the signed-in organisation, these pages redirect with 303 to guidance, except for a valid Transport POST. Transport validates the submitted form in this case: a valid submission shows the existing 400 "Your session has expired" response; an invalid submission redirects to guidance. Neither saves anything.
- Consignment and commodity details also require a saved notification for the active draft ID. An unsaved draft redirects with 303 to transport details before form validation or commodity reference data is loaded.
- Commodity details also require saved arrival details, a recognised country of export and, for a rest-of-the-world country, a non-blank CHED reference. If any are missing, GET and POST redirect with 303 to consignment details before loading commodity reference data or saving. The guard does not recheck the arrival time against the current date and time.
- Review extracted information and its temporary document-review page use the shared guard and require a saved notification for the active draft ID.
- With an active draft, POST forms must carry its `journeyId`. A missing or different ID is rejected without saving or displaying validation errors. Once the page's prerequisites are met, the rejected submission redirects with 303 to that same page for the current notification. No message or banner is added; the rejection is logged. Rendering and saving use the draft checked by the guard, not the result of a second lookup that could pick up a newer Start.
- Completed pages remain accessible and pre-fill their saved answers. Revisiting or editing transport does not clear saved arrival details. Only persisted answers establish progress; page visits and invalid submissions do not unlock later pages.
- Viewing guidance does not reset access. Starting a different notification replaces the active draft ID, so the previous notification's saved transport cannot unlock consignment for the new one.
- Backend and cache failures propagate to the normal error response rather than being treated as an unfinished prerequisite.

The guard controls access and stale-form rejection, not successful onward navigation.

## Review extracted information page

`GET /notification/review-extracted-information` is registered with the guard option `requiresTransport: true`, so it redirects to guidance without a started notification and to transport details without a saved one. Its [controller](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/review-extracted-information/controller.js) reads the `page` query parameter, takes that page from the [document summary service](document-summary.md) (10 entries per page; an invalid value falls back to page 1) and maps each entry for the [template](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/review-extracted-information/index.njk).

The controller also uses the guarded draft to show the Commodity details card above Document summary. The card is the `commodity-review/index.njk` partial and is always shown. Its table has Commodity code, Species and Weight (kg) columns, with one row per commodity and species pair in saved order. All commodity rows are shown; the table has no fixed height or vertical scrolling. On narrow screens, the table sits in a labelled, keyboard-focusable region (`role="region"`, labelled by the card heading) that scrolls horizontally without widening the whole page, like the document summary. The `en-GB` formatter in `commodity-review/index.js` prints the species' net weight with a thousands comma, rounded to at most 3 decimal places without trailing zeroes (for example, `12,345.126`); weights below 0.0005 kg show as `0`. The saved weight is not changed. When no commodities are saved, the table keeps its headers and has a single row, "No commodity details added.", spanning all three columns. **Change** links to `/notification/commodity-details?from=review&page=N`, where `N` is the current review page. Commodity details keeps that context in hidden `from` and `reviewPage` fields, and its Back link returns to the same review page. The client posts these fields with the form. After a confirmed save, the JSON `redirectUrl` is the review page (`/notification/review-extracted-information?page=N`) only when `from` is exactly `review`; otherwise it is the normal next page (`commodityDetailsNextPageUrl`). The shared `review-extracted-information/review-return.js` helper builds the review URL itself and never uses a URL from the request; a page that is not a positive whole number becomes page 1. Without the marker, Back links are unchanged. Editing commodities still requires JavaScript, as on the existing Commodity details page.

The Consignment details card appears above Commodity details and shows the saved port of entry, expected arrival date and time, and country of export. Port and country codes are displayed as names from the existing reference lists, or as the saved code if no name is found. Missing values show "Not provided". Arrival is displayed in UK local time as `DD/MM/YYYY at HH:mm`; this design format is awaiting confirmation. A non-blank saved CHED reference is shown in a fourth row, regardless of the saved country.

The card's **Change** link opens Consignment details with a fixed `from=review` marker and the current summary page number. On a valid save or Back, the user returns to that review page. Validation-error redisplay retains the marker and page number; invalid page numbers fall back to page 1. Only the exact marker `review` activates this behaviour, and the destination is constructed by the server, not taken as a URL from the request. Consignment details and Commodity details use the same `review-return.js` helper for this. The normal journey continues to Commodity details after saving and back to Transport details. The shared stale-form guard remains unchanged and drops this return context when it redirects a superseded form.

- A success notification banner titled "Documents ready to review" appears above the "Document summary" table.
- The count line shows, for example, "Showing 1 to 10 of 23 documents" on page 1 of the current seed.
- When there is more than one page, a GOV.UK pagination component below the table links to each page as `?page=N`, with Previous and Next links where applicable. The page title includes the current page and page count. The current seed has three pages.
- Type labels are Catch Certificate, Processing Statement, Non-Manipulation Declaration and Other. An extracted record with no reference shows "No reference could be extracted" and keeps its Review link.
- "Fields extracted" shows `extracted/total` as plain text, such as `15/42`, with no colour treatment. Totals are 42 for Catch Certificate, 8 for Processing Statement and 10 for Non-Manipulation Declaration.
- An entry with no extracted field counts (an unprocessable file, or an unclassifiable entry in a pack) stays in the list as type Other, with "No data for review" as its reference, "N/A" under Fields extracted and an empty Review cell. Design accepted this wording and placement for now (December 2026); it may be revisited after data extraction.
- Catch Certificate, Processing Statement and Non-Manipulation Declaration entries with extracted data link to a guarded informational placeholder at `/notification/review-extracted-information/documents/{id}`. Its Back link returns to the summary page the user came from. If a non-empty summary has no matching reviewable ID, the page returns 404. The link text is "Review" with a visually hidden label of the reference, or the type and file name when there is no reference. Detailed review is not implemented.
- The Back link goes to `/notification/commodity-details`. Rows for entries from the same file share a row-group header that displays the file name in regular weight.
- If the summary cannot be loaded or is empty, both the summary page and the document review placeholder log the failure and show a 503 page with a retry link to the same URL, including `?page=N`. The 503 page does not show Save and continue or change the notification. A summary containing only unprocessable files is still shown.
- Save and continue posts a CSRF-protected form through the shared guard and redirects importers (303) to `/notification/declaration`. It does not save or submit the notification. The declaration Back link preserves a valid `?page=N`.

## Guidance page

`GET /notification/guidance` renders a page titled "Submit your seafood import notification" ([controller](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/guidance/controller.js), [tests](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/guidance/controller.test.js)). The home page's "Create a new import notification" button links here.

- Sections: Before you start, Documents you need, What happens when you upload your documents, Check the information carefully, and Related content.
- Two expandable details panels cover "Help with required documents" and "Help with additional documents". They come from the [document help partial](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/common/templates/partials/notification-document-help.njk).
- A "Back" link returns to `/`, and a related-content aside lists four guidance links.
- Viewing guidance does not start a journey. "Start now" submits a CSRF-protected `POST /notification/guidance`, starts a distinct browser journey and redirects to `/notification/transport-details`. Repeating the same Start request does not create another journey; a later Start from a newly loaded guidance page does.

## Transport details page

| Method | Path                              | Behavior                                                                                                                                                                                                                                |
| ------ | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/notification/transport-details` | Loads the current journey and renders the page, preselecting the saved transport method. With no current journey, redirects to guidance.                                                                                                |
| POST   | `/notification/transport-details` | Validates `transportMethod` and the journey ID, saves the current draft and redirects with 303 to `/notification/consignment-details`. A form from a superseded journey redirects to the current Transport details page without saving. |

The `transportMethod` radios submit the API's **transport mode** codes. The form and the API response validator use the same [transport choices](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/common/constants/transport-methods.js):

| Label          | Form and API value |
| -------------- | ------------------ |
| Ship or vessel | `VESSEL`           |
| Air freight    | `AIR_FREIGHT`      |
| Road vehicle   | `ROAD_VEHICLE`     |

The draft service saves the selected value as `notification.transport.mode`. When the importer returns, the saved mode selects the matching radio without translation.

- Guidance, transport, consignment and commodity forms carry a hidden `journeyId` field (a UUID). The guidance page generates a fresh one per render; the question pages use the active draft ID, including on validation-error redisplay where applicable.
- After the route guard passes, an invalid transport selection re-renders the page with status 400, an error summary and the message "Select how the consignment is being transported", and the page title is prefixed with `Error:`.
- The template includes the CSRF `crumb` hidden field and a back link to `/notification/guidance`.

## Consignment details

| Method | Path                                | Behavior                                                                                                                                                                                                               |
| ------ | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/notification/consignment-details` | After route guarding, pre-fills saved arrival and export details. Back normally links to transport details; with `from=review`, it returns to the review page.                                                         |
| POST   | `/notification/consignment-details` | After route guarding and draft-ID checks, validates and PATCHes details, redisplaying invalid values with HTTP 400 or redirecting with 303 to commodity details, or to review when the fixed review marker is present. |

- Consignment submissions require a CSRF token and the active draft ID. Validation errors include a linked error summary, inline messages and an `Error:` page-title prefix.
- The date hint shows "For example, D M YYYY". Starting two UK calendar days from today, it uses the first date with a day of 13 or more and a month from January to September, following [GOV.UK guidance on example dates](https://design-system.service.gov.uk/patterns/dates/#how-to-write-dates). This rule applies only to the example, not to the dates importers can enter. The server recalculates the hint on GET and validation-error redisplay without changing entered or saved values. An open page keeps its example until the next server render.
- [Arrival validation](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/consignment-details/validation.js) interprets the entered date and time in `Europe/London`. Arrival must be at least two elapsed hours and no more than one calendar year after the server-clock instant captured at submission. Both bounds are inclusive, and submission seconds and milliseconds are retained; at 14:30:45, the earliest valid minute is 16:31.
- The calendar-year maximum keeps the UK-local time of day, clamping a 29 February anniversary to 28 February. If the anniversary falls in the spring-clock gap, it moves forward by that gap. Repeated autumn-clock times use their first occurrence, both for arrival input and the anniversary cutoff. Nonexistent spring-clock arrival times are rejected, not adjusted.
- Date and time are both required. Missing or malformed components retain their existing messages and field-specific highlighting; the combined arrival window is checked only once both date and time are complete and valid.
- Below the minimum, including past arrivals, the message is "The expected date and time of arrival must be at least 2 hours in the future". Above the maximum, it is "The expected date and time of arrival must be no more than 1 year in the future". Either error highlights all five date/time inputs and appears beside both groups, with one summary entry linking to the day input.
- A nonexistent arrival time instead shows "The expected time of arrival does not exist on this date because the UK clocks go forward", highlights hour and minute, and links one summary entry to hour. No window error is added for that input.
- Port options are temporarily seeded from the static [`ports.json`](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/consignment-details/ports.json) file (read by `ports.js` at startup), not loaded from a live directory. A submitted port must match one of these values, otherwise "Select a port of entry from the list" is shown. Their option values are upper-case port codes while the visible names remain title case. The list currently contains seaports only, so an air freight importer cannot choose an airport; ask Jason who owns the port and airport reference data and when it will replace the seeded list.
- A valid submission sends `organisationId`, `notification.arrival`, `notification.countryOfExport` and, for rest-of-the-world countries, `notification.ched.reference` in one `PATCH /notifications/{id}` request. Arrival uses the selected port code, `YYYY-MM-DD` and `HH:mm`. The page does not create a notification; the route guard redirects requests that have no active draft or have not saved transport before validation or saving.
- The [seeded country list](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/consignment-details/countries.json) is provisional until MDM provides reference data. Only entries with two-letter upper-case values are offered or accepted. British Antarctic Territory and Akrotiri and Dhekelia are temporarily unavailable because their placeholder identifiers cannot be saved by the backend; ask Jason how to represent them.
- The prototype classifies EU-27 countries as EU and every other listed country as rest of the world. The SPS exemption is deferred until MDM; ask Jason which countries it covers and when the data will be available.
- A rest-of-the-world country requires a CHED reference in the fixed `CHEDP.GB.YYYY.NNNNNNN` format. The form trims and uppercases input before validation. Non-GB codes require a separate backend schema-change ticket, per Rajesh. The reference is not checked against another service.
- The server discards any submitted CHED value for an EU country, so it is not validated or saved. [Client JavaScript](client-assets.md#ched-reference-module) reveals the CHED field for a rest-of-the-world country and hides it, keeping any value, when an EU country is selected. Without JavaScript, the field remains visible for all countries and the server applies the same validation; the field is therefore visible for EU users in that mode.
- The existing expandable TRACES NT guidance is retained as requested by UX. [GOV.UK guidance](https://www.gov.uk/guidance/import-of-products-animals-food-and-feed-system) describes using IPAFFS for Great Britain import notifications; ask Jason and the product team to confirm the guidance destination.
- The existing dropdown and multi-question page are retained for the prototype. The GOV.UK Design System recommends selects only as a last resort and generally starting with one question per page; revisit the journey with user research.
- The page does not send `borderControlPost`. The backend preserves its stored value. Port and border-control-post reconciliation is deferred, so the stored value can become stale when the port changes. A transport-mode change also leaves the arrival unchanged. Ask Jason who sets the border control post, from which reference data, and when reconciliation occurs.
- GET pre-fills the port, date and time from `notification.arrival.portOfEntry`, `expectedArrivalDate` and `expectedArrivalTime` (not `expectedArrivalAt`). Day and month are shown without leading zeroes; hour and minute retain two digits. A port code absent from the seeded options is left unselected while the date and time remain. A saved arrival is pre-filled even if it is now past; submitting it again shows the normal minimum-window error.
- GET also preselects the saved country and prefills a saved CHED independently of arrival. A country absent from the seeded options is left unselected; a saved CHED string with an older format is prefilled but must pass the current validation when resubmitted. Back from consignment loads transport details with the saved method selected.

## Draft session

[`draft-session.js`](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/services/notifications/draft-session.js) uses the browser's opaque Yar session ID to access a separate journey store (see [Sessions and caching](sessions-and-caching.md)). The store holds the current journey ID and organisation, plus used Start IDs. Start registration and replacement are atomic across instances sharing Redis, so overlapping Starts cannot lose a used ID or reactivate an older journey on retry while the journey session is valid. Existing Yar `notificationDraft` and `notificationStartedJourneys` entries are migrated on first access.

- The [journey store](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/services/notifications/journey-store.js) is created in `server.js` with the session cache TTL. With Redis, state is stored as JSON under the key `notification-journey:{sessionId}` with that TTL in milliseconds. Otherwise it is held in an in-process map whose entries expire after the same TTL.
- Migrating existing Yar values (`initialize`) only writes when no store state exists (Redis `SET ... NX`). `start` returns `false` without changing state if the journey ID was already used, so repeated Starts are idempotent; with Redis it runs as a single Lua script, and the in-process fallback does the same check in one synchronous step.
- Viewing guidance establishes an opaque browser session, but only Start reserves a journey UUID (`saved: false`). No backend notification is persisted until the first valid Transport details save. `loadDraft` looks up an existing notification through the API client.
- `loadSavedDraft` never starts a journey. It returns `null` when there is no session draft or when an unsaved session draft is not found on the backend; a saved draft missing from the backend still fails explicitly.
- `saveDraft` looks up the notification first. If found, it remembers it in the saved-draft cache before attempting PATCH, including when recovering a creation whose response was lost. The submitted selection can differ from the recovered mode.
- If an unsaved journey has no backend notification, `saveDraft` creates it with the existing journey UUID as the idempotency key. There is no automatic POST retry loop; a later submission performs GET-before-save again and retains the same UUID.
- Once a notification is found, created or updated, its identity and reference are stored in a separate `saved-notification-drafts` cache segment. Loading and saving do not rewrite the journey state, so a slow request for an older journey cannot restore it after a later Start.
- `saveDraft` throws if there is no active journey ("No active notification journey").
- On a valid consignment POST, the guard loads and checks the saved notification once. `saveConsignmentDetails` uses that notification's ID to PATCH only the submitted arrival and export details, without another GET or session lookup. It checks the returned reference against the one the guard read. If the PATCH fails, the request fails; it never creates a replacement notification.
- Errors are thrown if the notification belongs to a different organisation, the reference differs from the one in the session or saved-draft cache (on load or save) or changes during an update, or a previously saved draft cannot be found.
- The organisation ID comes from the signed-in user's credentials (`request.auth.credentials.organisationId`). An error is thrown if there is none.
- A session draft started under a different organisation is ignored. Transport details redirects to guidance until the new organisation explicitly starts its own journey.
- Signing out does not clear the browser journey session. A same-organisation user can continue its current journey after signing back in while the session is valid.
- Starting another journey replaces the browser's current journey, not the previously persisted notification. Earlier saved drafts remain in the backend but there is no dashboard or route to discover and resume them in this increment. Opening Transport details in another tab without starting again uses the current journey; saving a form from before a later Start does not write to the new one.
- A failed PATCH after recovery leaves the recovered draft in the saved-draft cache. If a later GET cannot find it, the service fails explicitly rather than recreating it.
- Backend creation replays return the original creation representation, which can differ from the current mode after updates. Returning to transport details reads the current state through GET; it does not use a creation replay to restore the selected choice. No original-mode session field or additional recovery state machine is used.

## Declaration and confirmation

- The importer or importer agent must continue from Review extracted information once per active draft. The review POST hands off to the declaration in every environment.
  The code is in the [declaration controller](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/declaration/controller.js) and [route plugin](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/declaration/index.js), with [tests](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/declaration/controller.test.js). Only importer and importer agent sessions can use these routes; other roles receive 403. The declaration version (`v1`), statement code (`IMPORT_NOTIFICATION_DECLARATION`) and wording are constants in the controller. The plugin sets `Cache-Control: no-store` on non-error responses for requests with an active draft.

- Entry: `continueToDeclaration(request, h)` requires an importer or importer agent, stores the active draft ID and an optional positive integer `page` query value in the session (`notificationDeclarationHandoff`) and redirects with 303 to `/notification/declaration`.
- Declaration GET loads the latest saved notification, including submitted ones. Without a saved notification it redirects with 303 to transport details. Without a handoff for that draft it redirects with 303 to `/notification/review-extracted-information`. A submitted notification redirects to its confirmation page.
- The page is titled "Confirm your notification" with the caption "Import notification". It shows the declaration wording followed by one checkbox labelled "I confirm the declaration above." The checkbox hint explains that the declaration does not replace any signature, validation or endorsement required on the IUU documents. Back links to `/notification/review-extracted-information`, with `?page=` when the handoff recorded one.
- The form carries `crumb`, `journeyId` and a `proof` hidden field. `proof` is an HMAC-SHA256, keyed with the session cookie password, over the Yar session ID, signed-in user ID, notification ID, `concurrencyToken`, declaration version, statement code and wording. If any of these changed since the form was rendered, the submission is not sent and the importer must confirm again.
- POST without the checkbox value `yes` redirects (303) to a GET showing "Confirm the declaration before continuing" in the error summary (linked to `#confirmation`) and inline, with an `Error:` title prefix and status 400. A mismatched or malformed `proof` redirects the same way with 409 and "The notification or declaration has changed. Check it and confirm the declaration again."
- A valid POST calls `notificationsClient.submit` with the `concurrencyToken`, declaration version and one accepted statement code. On success the returned reference must match the loaded notification's reference, then the importer is redirected (303) to `/notification/confirmation/{id}`. No frontend PATCH records acceptance.
- Failures redirect (303) to `/notification/declaration?result={uuid}`, so the browser does not stay on a POST response. The failure is held in the session and is shown only to the same user and draft, and, for the form-submitted POST, only while `proof` matches. Its status code is the outcome:
  - 422 (not ready from the API): shows "Your notification has not been submitted. Your answers are still saved." Transport and arrival link to their pages; export country, region and CHED link to the Country of export field on Consignment details; commodity, species and weight errors link to Commodity details. Other paths give a generic message. The form is hidden.
  - 503: for other submit failures the frontend re-reads the notification. A `SUBMITTED` result goes to confirmation only if the saved record matches the original submission and draft reference; a mismatch uses the standard server error page. If the notification is still a draft, a changed `concurrencyToken` shows the 409 changed message; otherwise it shows "We could not submit your notification. Your answers are still saved. Try again." If the re-read also fails it shows "We could not check whether your notification was submitted. Try again to check or complete the same notification." The checkbox is pre-ticked and the button reads "Try again".
  - 409: the notification or declaration changed.
- If the notification cannot be loaded on a retry after a 503 failure for the same draft, the page or POST redirect keeps showing the uncertain-outcome message rather than failing.
- Confirmation (`GET /notification/confirmation/{journeyId}`) uses the guard with `readSaved` and `allowSubmitted`. It returns 404 unless the journey ID is the active notification's and its status is `SUBMITTED`, and shows "Import notification submitted" with the FIS reference and a "Return to your imports" link to `/`. A new Start makes an older confirmation unavailable.
- An importer agent can submit an accessible draft owned by their agency that was recorded as agent-created at first save. Older agency drafts without that metadata remain saved, but the declaration page explains that the agent must start a new notification to submit. An agent with existing access may sign a colleague's draft. No importer selection or new draft sharing is added. See [Configuration](configuration.md#notification-submission) for the declaration version and wording.

## Notification API client

[`client.js`](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/services/notifications/client.js) calls the backend at `NOTIFICATION_API_URL`, which defaults to `http://localhost:8085` locally and to `https://trade-imports-fish-be.{ENVIRONMENT}.cdp-int.defra.cloud` in CDP environments; see [Configuration](configuration.md).

| Operation | Request                           | Notes                                                                           |
| --------- | --------------------------------- | ------------------------------------------------------------------------------- |
| `find`    | `GET /notifications/{id}`         | A 404 returns `null`; other non-200 statuses throw.                             |
| `create`  | `POST /notifications`             | Sends an `Idempotency-Key` header equal to the draft ID; 200 or 201 accepted.   |
| `update`  | `PATCH /notifications/{id}`       | 200 accepted; transport, consignment and commodity details are sent separately. |
| `submit`  | `POST /notifications/{id}/submit` | Submits the active draft once the importer or agent accepts the declaration.    |

Each write sends `Content-Type: application/json`. On an agent's first save, creation includes `createdBy` with the signed-in user's ID and `actingAs: AGENT`; later PATCH requests do not change it. A transport patch is:

```json
{
  "organisationId": "represented-importer",
  "notification": {
    "transport": {
      "mode": "AIR_FREIGHT"
    }
  }
}
```

A rest-of-the-world consignment patch is:

```json
{
  "organisationId": "represented-importer",
  "notification": {
    "arrival": {
      "portOfEntry": "FELIXSTOWE",
      "expectedArrivalDate": "2027-06-15",
      "expectedArrivalTime": "09:05"
    },
    "countryOfExport": "NO",
    "ched": { "reference": "CHEDP.GB.2026.1234567" }
  }
}
```

For an EU country, the frontend omits `ched`; the backend removes any previously saved CHED. These are partial updates, not JSON Merge Patch. Organisation and at least one supported section are required; explicit nulls, legacy `transportMethod` and unsupported notification write fields are rejected with 400. The frontend constructs a minimal payload instead of echoing a fetched notification or its other sections.

Successful responses include the following required envelope. The optional `arrival` section is shown when present:

```json
{
  "id": "a495eae6-c0c8-4b79-b032-f0bb8f2f377e",
  "reference": "GBN-FIS-26-AXN04",
  "organisationId": "represented-importer",
  "status": "DRAFT",
  "notification": {
    "transport": {
      "mode": "AIR_FREIGHT"
    },
    "arrival": {
      "portOfEntry": "FELIXSTOWE",
      "expectedArrivalDate": "2027-06-15",
      "expectedArrivalTime": "09:05",
      "expectedArrivalAt": "2027-06-15T08:05:00Z",
      "borderControlPost": "FELIXSTOWE"
    },
    "countryOfExport": "NO",
    "exportRegion": "REST_OF_WORLD",
    "ched": { "reference": "CHEDP.GB.2026.1234567" }
  },
  "createdAt": "2026-11-16T16:00:00.123Z",
  "updatedAt": "2026-11-16T17:00:00.123Z"
}
```

- The matching backend returns 201 for creation and 200 for an identical creation replay, both with `Location`; the journey UUID becomes the notification ID. The client accepts these statuses without adding a separate `Location` validation requirement.
- PATCH returns 200 even for an unchanged mode. The client accepts only 200 for PATCH and rejects the creation-only 201. The matching backend contract refreshes `updatedAt` after successful saves; the frontend does not skip unchanged saves or generate timestamps itself.
- GET returns 200 with current state. Only GET 404 returns `null`; failed writes, other unexpected statuses, malformed responses and network/timeout errors propagate as failures and do not produce a successful browser redirect.
- A 409 on create or update throws an error with `statusCode: 409` and an operation-specific message. A 409 on GET is treated like any other unexpected read status.
- The configured tracing header (`TRACING_HEADER`) is forwarded when present on the incoming request.
- Redirects are not followed, and requests time out after 10 seconds.
- Draft responses require `id` (UUID), `reference` (pattern `GBN-FIS-NN-XXXXX`), `status` of `DRAFT`, `organisationId`, ISO `createdAt` and `updatedAt`, and nested `notification.transport.mode` in the canonical set. `notification.arrival` is optional; when present its port code, date, time and `expectedArrivalAt` are validated. Additional arrival fields such as `borderControlPost` are accepted and preserved. Legacy flat responses are not an alternative contract.
- An optional `createdBy` is validated when present: it needs a string `userId` and `actingAs` of `IMPORTER` or `AGENT`. When a write sends `createdBy`, the response must return the same values. The declaration controller uses `actingAs` to check that an importer agent's draft was recorded as agent-created.
- Optional `countryOfExport`, `exportRegion` and `ched` are validated when present. The CHED reference can be absent or an older string format on read, so users can correct it; malformed response structures are rejected.
- The returned `id` must match the request. For writes, the organisation and submitted notification fields must match the response. For export details the client also checks the expected derived region and, for an EU save, that `ched` is absent. For commodities, the client matches by commodity and species code rather than list order and checks weights and names against the values it sent. Codes are trimmed and case-folded for matching, and the check fails if the response repeats a commodity or a species code within a commodity.
- Validation preserves additional response sections and metadata, including within `notification` and `transport`. It checks the required frontend subset, not the complete backend schema, and does not reject or strip sections simply because the frontend cannot edit them.

### Submission

The client sends the reviewed draft's `concurrencyToken` and the declaration version and statements. It takes the signer and organisation from the authenticated session. For an agent it also sends the session's organisation name as `agentName`. A successful response must have status `SUBMITTED`, a `submittedAt` timestamp, a required integer `concurrencyToken`, a required `arrival` and a `declaration` with `optionVersion`, `acceptedByUserId`, `acceptedAt` and unique accepted statement codes. It must also match the request: same notification ID and organisation, a `concurrencyToken` one higher than the one sent, the signer's user ID, the declaration version and the same accepted statements. Agent responses must also include the submitted agency name and `responsibleParty: AGENT`. `find` can re-read a submitted record, but the draft session does not allow it to be used as an editable draft. Draft responses may include an integer `concurrencyToken`; the declaration controller throws if the saved notification has no valid one.

The backend validates the full submitted JSON Schema before saving. `409` (conflict) and `422` (not ready) responses must carry a problem body whose `status` matches the HTTP status, with an `errors` object required for `422`. They are surfaced as `NotificationSubmissionError`, retaining the API problem details; other statuses throw a generic error. The declaration controller treats `422` as a readiness failure and recovers from other errors by re-reading the notification; see [Declaration and confirmation](#declaration-and-confirmation).

## Commodity details page

### Loading the form

After the journey guard passes, `GET /notification/commodity-details` loads [commodity reference data](reference-data.md) and renders the form with the reference data, any saved commodities and the draft ID. It returns an HTTP 503 error page if the reference data cannot be loaded. When opened from review with `?from=review&page=N`, it also renders hidden return fields and a Back link to that review page. The [client module](client-assets.md#commodity-details-module) builds the dropdowns and renders the saved rows from the embedded data.

### Validating and saving selections

The POST controller in `src/server/routes/notification/commodity-details/controller.js` reads the grouped list from the `commodities` field. It uses `src/server/routes/notification/commodity-details/validation.js` to check the structure, duplicate codes and weights before loading reference data to check membership:

- The list must contain at least one commodity. Each commodity requires a `commodityCode`, a `totalNetWeightKg` and at least one species; `description` is optional.
- Each species requires a `speciesCode`, a `commonName` and a `netWeightKg`; `scientificName` is optional.
- Weights must be finite and greater than zero. Each species weight must have no more than 3 decimal places, ignoring trailing zeros (`hasAtMostWeightDecimalPlaces()` in `src/common/commodity-weights.js`, also used by the browser); for example, `1.234` and `0.001` are accepted but `1.2345` and `0.0004` are rejected. As with other invalid data, this produces the generic save error rather than an inline field error. The server checks that the commodity's `totalNetWeightKg` exactly equals the decimal sum of its species weights (for example, `0.1` kg and `0.2` kg total `0.3` kg). The sum comes from `sumSpeciesWeights()` in `src/common/commodity-weights.js`, which the browser also uses. It rejects a total that overflows or cannot be sent exactly as a JSON number, and the server treats that as invalid. Weights and totals are sent to the API as JSON numbers.
- Each commodity code must be unique in the list and present in the server reference data. Each species code must be unique within its commodity and present in that commodity's species list. The server trims surrounding whitespace and compares codes without regard to case for both lookup and duplicate detection.

Before saving, the handler replaces the browser labels with the reference data's commodity `name` (saved as `description`) and the species `commonName` and `scientificName`. If the reference data has no scientific name, the handler omits it. The saved codes come from the reference data's commodity `code` and species `faoCode`. The validated weights are unchanged.

The [draft service](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/services/notifications/draft-session.js) sends these values as `notification.commodities` in a PATCH to the draft checked by the guard, without a second journey lookup. The [API client](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/services/notifications/client.js) checks that the returned list matches what it sent before the handler reports success.

| HTTP status | Response and meaning                                                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 200         | `{"success":true,"redirectUrl":"/notification/review-extracted-information"}`: the save was confirmed and the browser navigates to review.        |
| 400         | `{"message":"Check the commodity details and try again."}`: validation failed and the handler did not attempt to save.                            |
| 409         | A `message` describing the draft conflict.                                                                                                        |
| 500         | `{"message":"We could not confirm that your commodity details were saved. Try again later."}`: the handler could not attempt or confirm the save. |

If reference data is unavailable during POST, the handler returns 500 **without** attempting to save. Other 500 responses, such as a mismatch in the returned commodity list, do not establish whether the backend saved the changes.

In `src/server/routes/notification/commodity-details/`, `validation.test.js` checks submission rules, reference membership and canonical values. `controller.test.js` checks rendering, redirects, saves and errors through `server.inject()` with reference data and the notification API client mocked.

## Supporting documents page

The upload routes are registered in [`upload-documents/index.js`](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/upload-documents/index.js), each behind the notification journey guard (`requiresTransport: true`):

| Method | Path                                                         | Behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------ | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/notification/upload-documents`                             | Renders the page, restores attached rows from the notification API when the frontend cache is empty, initiates an upload if none exists, checks a batch on return from the uploader and attaches ready batches to the notification.                                                                                                                                                                                                                                                                       |
| POST   | `/notification/upload-documents`                             | Checks that at least one document is attached and nothing is still uploading, then continues to review. It does not write to the notification API.                                                                                                                                                                                                                                                                                                                                                        |
| POST   | `/notification/upload-documents/initiate`                    | Opens a batch. Returns `{"uploadUrl"}` when JSON is requested; otherwise redirects to the upload page (303).                                                                                                                                                                                                                                                                                                                                                                                              |
| POST   | `/notification/upload-documents/remove/{uploadId}/{fileId?}` | Removes one file, or discards the batch when no file ID is given, then redirects to the upload page. A file removed before its batch is attached is hidden and sent with `removed: true` in the set write. For a batch already saved to the backend, the file is first removed with `DELETE /document-uploads/{uploadId}/document-sets/files/{fileId}`; if that fails, the page redisplays with HTTP 503 and the error summary “We could not remove the document. Try again later.” and the file is kept. |
| GET    | `/notification/upload-documents/status/{uploadId}`           | Returns the batch status (`attaching` while a ready batch is not yet attached) and an array of file statuses, without exposing the uploader's status URL or file storage details.                                                                                                                                                                                                                                                                                                                         |

The page requires a saved notification with saved commodity details for the active draft; without commodities it redirects (303) to `/notification/commodity-details`. Its Back link returns to `/notification/commodity-details`. The page has the heading “Supporting documents” and sections “Documents to upload” (Catch Certificates, Processing Statements, Non-Manipulation Declarations and any other relevant supporting documentation), “Uploaded documents” and “After you upload”. The hint reads “Upload files in PDF, JPEG or PNG format. Maximum file size: {size} per file.”, where the size is shown in MB when it is a whole number of megabytes, otherwise in KB. The [enhanced GOV.UK file upload component](https://design-system.service.gov.uk/components/file-upload/enhanced/) allows selection or drag and drop of multiple PDF, JPG and PNG files. The size limit shown is per file and comes from `CDP_UPLOADER_MAX_FILE_SIZE`. The browser submits all selected files in one multipart request directly to CDP Uploader. The frontend server does not read the file bytes. With JavaScript, [selecting files submits them immediately](client-assets.md#upload-documents-module), showing each as “Uploading” in the table; the “Upload documents” button is hidden. Without JavaScript, users select multiple files and choose “Upload documents”.

The uploader is initiated with a redirect URL, accepted MIME types, maximum size, S3 bucket and S3 path `notifications/{notificationReference}`, using the saved notification's reference rather than the draft ID. The response must include `uploadId`, `uploadUrl` and an HTTP(S) `statusUrl` without credentials. A draft ID and unique return ID in the redirect URL associate the uploader's return with the correct batch. Deployed environments must set `CDP_DOCUMENTS_BUCKET`; see [Configuration](configuration.md#cdp-uploader).

After CDP Uploader opens a session, the frontend registers it with `POST /notifications/{id}/document-uploads` on the notification API, using the saved notification's ID. The request includes the signed-in organisation ID and the uploader's `uploadId`. The API returns `201 Created` with no body or `Location` header. The return ID remains frontend-only for matching the browser redirect to the cached batch. Both automatic and user-triggered initiation wait for registration to succeed before caching the batch or making its upload URL available. If registration fails, the frontend logs the error and the user can start a new batch.

The `supporting-document-uploads` cache segment (on the session cache, keyed by draft ID) retains batches and their file results across reloads. With JavaScript, the browser records the selection time in a hidden `uploadStartedAt` field on the uploader form; the uploader returns it, and the frontend stores it on each file of that selection and shows it in UK time. The value is sent unchanged as each file's `uploadStartedAt` in the set write, including on retry. Without JavaScript, or if the value is not an ISO-8601 UTC timestamp, the key is omitted (never `null`) and the date is left blank rather than substituted. No scan is shown before the upload is submitted. The “Uploaded documents” table has the columns “Document name”, “Status”, “Date uploaded” and a visually hidden “Actions” column holding each file's Remove button. It shows each file with a status tag: Uploading, Uploaded, Rejected, Not uploaded, Lost or Expired. An accepted file shows Uploaded only after the notification API confirms its batch is attached; until then it shows Uploading. The count above the table includes only attached, accepted files. A missing file name or upload date is shown as a blank cell. A complete PDF, JPEG or PNG is accepted (by detected content type or file extension); a rejected file shows the uploader's reason when available. A batch that returns with no files shows “No files were uploaded. Choose files and try again.” A missing batch is marked lost. An initiated or pending batch older than 10 minutes is marked expired on page load. When a status check fails, the server logs the error and retains the batch for retry; the status route then responds with HTTP 503 and `statusFailure: true`, and the page shows “We could not check the upload status. Try again shortly.” for a pending batch.

If the first upload cannot be initiated when the page loads, the page is shown with HTTP 503 and an error summary linking to the “Choose files” button. When no upload form is open and nothing is pending, that button (“Choose files” or “Choose more files”) posts to the initiate route to open a new batch. If that route cannot open a batch, it logs the error and responds with HTTP 500 and `{"message": "We could not start the upload. Try again."}` when JSON is requested; otherwise it redisplays the page with HTTP 503 and the same error summary. The status route returns 404 with `{"status": "lost"}` for an unknown batch.

The server shares the file status values in [`FileStatus`](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/common/constants/file-status.js). The uploader's `complete` status is distinct from the frontend's `accepted` status: a completed file can still be rejected by the frontend's format check. A rejected file is also distinct from a rejected promise when saving a document set.

With JavaScript, [the browser polls for status changes](client-assets.md#upload-documents-module). Without JavaScript, a “Check upload status” button refreshes the pending batches. The server checks them concurrently and saves their results together. A pending batch can be discarded, and files can be removed individually while uploading or once complete.

When a batch is ready and has an accepted file, the page load or status check that finds it attaches it with `POST /document-uploads/{uploadId}/document-sets` on the notification API. The request includes the signed-in organisation ID, the `ready` upload status and the uploader's file metadata, including rejected files. Each file carries its `uploadStartedAt` when known, and a file the user removed before attachment is kept in the request with `removed: true` so the API records it as deleted while the other files attach. A batch whose files have all been removed no longer blocks Save and continue or shows errors, but is still written when ready: the page keeps checking its status with a hidden status element (without the "still uploading" message), each page load refreshes it, and Save and continue sends its write first when it is ready. Its write is retried on every page load or status check until it succeeds, and stops only on `409 Conflict`, which is logged but not shown. Ready batches are attached concurrently and independently. Only `201 Created`, or `200 OK` for an identical retry, confirms attachment; the batch is then marked as saved and not sent again. After any other response, a redirect, a timeout or a network error, the error is logged, the files stay Uploading and the identical request is retried on the next page load or status check. If the retry also fails, or the API returns `409 Conflict` (which is not retried), the page shows the error summary “We could not save your supporting documents. Try again later.” and stops polling that batch.

When the frontend cache has no batches for the draft, the page, initiate route and Save and continue first call `GET /notifications/{id}/documents?organisationId=` and show the returned files as Uploaded, in attachment order, with a `null` file name or upload time as a blank cell. Restored rows are cached and can be removed with the `DELETE` above. If the read fails, the error is logged with its status, the page shows only the error summary “We could not load your supporting documents. Refresh the page to try again.” without upload controls or the count, and Save and continue is blocked; the response is HTTP 500 for a `4xx` from the API and 503 otherwise. The read is retried on the next request.

`POST /notification/upload-documents` redirects (303) to `/notification/review-extracted-information` when at least one accepted file is attached. It returns HTTP 503 with the save error if a batch could not be attached, or HTTP 400 in two cases. If a batch is still uploading, the page shows “Wait for all files to finish uploading before continuing” in an error summary and as an inline error directly below the “Uploaded documents” heading, above the table. The summary links to that inline error, which can take focus. If no accepted file is attached, the page shows “Upload at least one document successfully before continuing” in an error summary and as an inline error on the file selector. The summary links to the file selector, or to the “Choose files” button when no upload form is open. The page title is prefixed with `Error:` whenever an error summary is shown.

## Validation boundaries and release dependency

The existing [API-client tests](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/services/notifications/client.test.js) mock fetch. [Draft-session tests](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/services/notifications/draft-session.test.js) mock the API client, while the [transport-route tests](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/transport-details/controller.test.js) and [consignment-route tests](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/consignment-details/controller.test.js) exercise the real frontend through `server.inject()` with that client mocked. The [arrival-validation tests](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/consignment-details/validation.test.js) cover form validation and API formatting; [transport-model tests](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/routes/notification/transport-details/model.test.js) exercise transport form presentation. These tests cover the frontend contract and recovery safeguards; they do not prove compatibility with a running backend or backend timestamp refresh behaviour. Real frontend-backend checks must be reported separately.

This frontend requires a backend that supports nested canonical transport creation, PATCH for transport, consignment (including export country and CHED) and commodity details, and GET as described above. Declaration also requires the submit endpoint and a version increment on every draft PATCH. It has no legacy API compatibility path. See [Deployment](deployment.md#notification-api-release-dependency) for the release dependency; coordination remains a separate team decision.
