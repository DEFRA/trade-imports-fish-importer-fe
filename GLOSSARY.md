# Fish import notifications

Shared business vocabulary for the fish importer notification journey.

## Language

**Transport mode**:
The means by which an imported fish consignment is transported: vessel, air freight or road vehicle.
_Avoid_: Transport method

**Draft notification**:
An import notification that has been saved but has not yet been submitted.
_Avoid_: Journey token

**Importer agent**:
A person acting on behalf of an importer in the notification journey. The agent's organisation is distinct from the importer it represents.

**Responsible party**:
The importer or agent responsible for the notification. This is distinct from the identity of the person who accepts the declaration.

**Import notification declaration**:
The importer or importer agent's confirmation that the notification is complete and accurate and that the required documents have been provided for the consignment. It is not a declaration on an individual supporting document.

**Organisation confirmation email address**:
The submitting organisation's contact address for notification confirmations. For a submitted notification, it is the address in use at submission, even if the organisation later changes it.

**Arrival**:
When and where the consignment is expected to arrive in Great Britain: its port of entry and expected arrival.

**Port of entry**:
The port or airport in Great Britain where the consignment arrives.
_Avoid_: Destination port, entry point

**Expected arrival**:
The date and time the consignment is expected to arrive at the port of entry, as given in UK local time.
_Avoid_: ETA, arrival time (when meaning the date as well)

**Country of export**:
The country the consignment is exported from.
_Avoid_: Country of origin, origin country

**CHED reference**:
The reference of the Common Health Entry Document (CHED-P) issued for the consignment.

**Document summary entry**:
A single extracted record listed in the document summary, or one file-only item when a file could not be processed or produced no records. Entries are counted separately even when they come from the same uploaded file. Importers see each entry as a "document".
_Avoid_: Extracted document (a file-only entry has nothing extracted)

**Upload visit**:
One viewing of the supporting documents page in one browser tab, from a fresh page load until the importer leaves it. Uploaded documents are shown on every visit, but failed files are shown, and block continuing, only on the visit that uploaded them.
_Avoid_: Session (one browser session can hold several visits)
