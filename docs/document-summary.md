# Document summary service

The [`document-summary`](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/services/document-summary/index.js) service provides seeded data and pagination for a summary of records extracted from uploaded documents. The [review extracted information page](notification-journey.md#review-extracted-information-page) renders the requested page of entries. The [submitted receipt](notification-journey.md#submitted-receipt) uses the same list without pagination and labels its references as examples on screen and in print; neither use persists these examples as uploaded documents.

See the [glossary](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/GLOSSARY.md) for the definition of a document summary entry.

## Data

`getDocumentSummary()` returns a deep copy (`structuredClone`) of the static list in [`seeded-document-summary.js`](https://github.com/DEFRA/trade-imports-fish-importer-fe/blob/main/src/server/services/document-summary/seeded-document-summary.js). It does not call an API. Callers can modify the result without changing the seed.

The list is an array of file groups, one per uploaded file:

| Field      | Meaning                                                                          |
| ---------- | -------------------------------------------------------------------------------- |
| `fileName` | Name of the uploaded file                                                        |
| `records`  | Extracted records for the file; empty when none were extracted                   |
| `type`     | File-level type for a group with no records (`other` in the seed)                |
| `status`   | File-level status for a group with no records (`unable-to-classify` in the seed) |

Each record has `id`, `type`, `fieldsExtracted` and `totalFields`, and usually a `reference`. Record types in the seed are `catch-certificate` (42 fields), `processing-statement` (8 fields), `non-manipulation-declaration` (10 fields) and `other`, whose field counts are `null`. The Spain pack includes an unclassifiable entry with type `other`, status `unable-to-classify` and no reference alongside its four classified records.

The seed follows Daragh's FISB-58 dummy-data spreadsheet: 15 files and 23 entries, including six unclassifiable entries. Five are file-only entries and one belongs to the Spain pack. The sheet's displayed total of 24 is treated as a typo.

## Pagination

`paginateDocumentSummary(fileGroups, pageNumber)` returns one page of entries, with a page size of 10.

- Each record is one entry. A group with no records is one file-only entry made of its `type` and `status`.
- Entries are counted individually, so records from the same file can fall on different pages.
- An invalid page number (not an integer, below 1 or beyond the last page) falls back to page 1.
- Entries on the page are regrouped by consecutive `fileName`.

The seed spans three pages of 10, 10 and 3 entries. The Spain pack starts with two entries on page 1 and continues with three on page 2; its file name appears on both pages.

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
