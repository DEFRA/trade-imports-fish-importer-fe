# Document summary service

The [`document-summary`](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/services/document-summary/index.js) service provides seeded data and pagination for a summary of records extracted from uploaded documents. The [review extracted information page](notification-journey.md#review-extracted-information-page) renders its first page of entries.

See the [glossary](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/GLOSSARY.md) for the definition of a document summary entry.

## Data

`getDocumentSummary()` returns a deep copy (`structuredClone`) of the static list in [`seeded-document-summary.js`](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/services/document-summary/seeded-document-summary.js). It does not call an API. Callers can modify the result without changing the seed.

The list is an array of file groups, one per uploaded file:

| Field      | Meaning                                                                                                    |
| ---------- | ---------------------------------------------------------------------------------------------------------- |
| `fileName` | Name of the uploaded file                                                                                  |
| `records`  | Extracted records for the file; empty when none were extracted                                             |
| `type`     | File-level type, present only on groups with no records (`non-manipulation-declaration` or `other`)        |
| `status`   | File-level status, present only on groups with no records (`no-records-extracted` or `unable-to-classify`) |

Each record has `id`, `type`, `fieldsExtracted` and `totalFields`, and usually a `reference` (one seeded record has none). Record types in the seed are `catch-certificate` (42 fields), `processing-statement` (8 fields), `non-manipulation-declaration` (10 fields) and `other`, whose field counts are `null`.

The seed currently contains 11 files and 18 entries: 16 records plus 2 file-only entries.

## Pagination

`paginateDocumentSummary(fileGroups, pageNumber)` returns one page of entries, with a page size of 10.

- Each record is one entry. A group with no records is one file-only entry made of its `type` and `status`.
- Entries are counted individually, so records from the same file can fall on different pages.
- An invalid page number (not an integer, below 1 or beyond the last page) falls back to page 1.
- Entries on the page are regrouped by consecutive `fileName`.

The result has these properties:

| Property       | Meaning                                                    |
| -------------- | ---------------------------------------------------------- |
| `groups`       | Array of `{ fileName, entries }` for the requested page    |
| `page`         | Page number used, after fallback                           |
| `totalPages`   | Number of pages                                            |
| `totalEntries` | Number of entries across all pages                         |
| `firstEntry`   | 1-based index of the first entry on the page, or 0 if none |
| `lastEntry`    | 1-based index of the last entry on the page                |

Behaviour is covered by [`index.test.js`](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/services/document-summary/index.test.js).
