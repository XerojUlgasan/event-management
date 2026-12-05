# Product scope and implementation

SALIKHA connects customers with independent event organizers. Customers use one account across businesses. Organizers manage their own storefronts and event records. Styled by AMAC also has legacy single-business pages.

## Product scope

Customers discover packages, services, venues, and past events, then submit an inquiry and follow it through chat. Organizers review inquiries, prepare private packages and quotations, and schedule event days. The AI agent helps customers find published offerings, gather inquiry details, and reach a human. Organizers decide prices and commitments.

**An inquiry is a request for review.** Submission, acceptance for processing, and operational scheduling do not reserve a date, set a final price, or confirm a booking.

**Outside scope.** Customer event payments, payment records and receipts for events, equipment and inventory management, and supplier coordination. Organizer subscriptions have their own checkout and payment history.

## Open decisions

- Booking confirmation, date holds, setup and cleanup buffers, cancellation and rescheduling policies, and any new quotation approval rules.
- Platform verification, publication approval, access restrictions, and how those decisions affect existing customer records.
- Venue selection on inquiries, availability rules, and venue search through the AI agent. Inquiries accept a separate free-text location today.
- Reporting definitions, additional menus and terms, and any new AI sources, handoff rules, or messaging channels.

## Current implementation

- **Accounts and Super Admin.** A customer can switch to any organizer workspace where they are an admin or active owner. Super Admin can read saved organizer profiles, publication status, and subscriptions. Verification, restrictions, cases, manual plan changes, and the platform audit log are unavailable. [Identity and permissions](identity.md)
- <a name="catalogs-and-media"></a>**Catalogs and media.** The SALIKHA homepage previews published organizers, packages, services, venues, and showcases, with up to three cards per section. Visitors can open the full category pages, organizer directory, or listing details. Organizers can update public business details and edit venues in the catalog workspace. [Landing discovery design](../../docs/salikha-landing-discovery.md) · [Catalog rules](catalog.md) · [Media and storage](../areas/api/references/external-image-urls.md)
- <a name="booking-requests-and-messages"></a>**Inquiries and messages.** Customers submit after review and follow their own records in My Events and Messages. Organizer members can read and reply in their workspace. The AMAC agent supports inquiry drafts, package and service search by text or photo, and human handoff. [Booking requests](booking-requests.md) · [Messages](messages.md)
- <a name="private-packages-and-quotations"></a><a name="operational-event-days"></a>**Quotations and event days.** Legacy admins can send and revise quotations and schedule ready requested days on accepted inquiries. The organizer workspace can view saved quotations and schedules. [Quotations](quotations.md) · [Event days](event-days.md)
- <a name="in-app-notifications"></a>**Notifications.** Customers receive request status and quotation alerts. Organizer admins receive alerts for new inquiries and requests for human review. Each alert has its own read state. [Notification API](../../apps/api/src/controllers/notifications/index.ts)
- <a name="organizer-subscriptions"></a>**Organizer subscriptions.** Starter uses Xendit for monthly checkout and manual renewal. Verified first payment activates the pending owner membership for private setup. Billing shows expiry and saved payment attempts. [Checkout routes and setup](../areas/api/references/structure-and-routes.md#organizer-subscription-checkout)
- <a name="admin-agent-settings"></a><a name="admin-knowledge-catalog"></a>**AI settings and catalog knowledge.** Legacy admins can publish and test agent settings, check indexing coverage, and test catalog search. Customer catalog search uses published listings. [Agent settings API](../../apps/api/src/controllers/ai-agent-settings/index.ts) · [Indexing and retrieval](../areas/ai/references/standards-and-verification.md#retrieval-and-knowledge)
- <a name="admin-supporting-documents"></a><a name="supporting-documents"></a>**Supporting Documents.** Owners and admins can upload and test searchable PDFs for their selected organizer. The workspace tester filters by organizer. The AMAC chat lookup still searches the shared collection. [Organizer document routes](../../apps/api/src/controllers/supporting-documents/organizer-routes.ts) · [AMAC document lookup](../../apps/api/src/services/ai/tools/search-supporting-documents.ts)

## Interview sources

These Prevail Events Management interviews informed the original single-business scope.

[Full transcript](../../transcriptions/full-transcription.md) · [Video 1](../../transcriptions/video-1.md) · [Video 2](../../transcriptions/video-2.md)
