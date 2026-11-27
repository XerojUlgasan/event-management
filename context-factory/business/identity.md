# Identity and responsibilities

Registration creates one global account. Customer and admin permissions are evaluated within each organizer workspace. Only a provisioned organizer admin membership grants access to that organizer's administration tools.

This reference describes how the roles should work. Some workflows are still planned; the [current implementation](product.md#current-implementation) records what is available today.

## Admin

The admin manages the relationship with the customer and organizes the event. The legacy `/app` workspace uses the saved account role and its own unassigned records.

- Communicates with customers, gathers their requirements, and discusses package choices and changes.
- Handles requests for a custom package or service to be added to the customer's package, agreeing on the details and physical event location with the customer.
- Reviews booking requests, updates their status, and manages event scheduling. Accepting a request for processing does not itself reserve a date or confirm a booking.

## Customer

Customers browse packages and services. They discuss their event with the admin, including custom package requirements, service additions, and the physical event location. They can follow the status and progress of their own booking request and conversations.

## Account boundaries

Signing in proves who a person is. The backend looks up the account's membership when a request selects an organizer. A first booking or signed-in conversation creates that organizer's customer record, including when a customer claims an anonymous conversation. The customer can view their own submitted event inquiries across organizers in the account panel. Connecting another sign-in method preserves the account and its memberships. Matching email addresses do not automatically combine accounts.

The [product scope](product.md#product-scope) governs quotation, confirmation, and other business rules beyond these responsibilities.
