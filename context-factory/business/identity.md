# Identity and responsibilities

SALIKHA has customer, organizer admin, and platform Super Admin access. Public registration creates a customer account. The saved account roles are `customer`, `admin`, and `super_admin`.

This reference describes how the roles should work. Some workflows are still planned; the [current implementation](product.md#current-implementation) records what is available today.

## Admin

An organizer administrator has the saved `admin` account role and an admin membership for the business. The administrator manages customer relationships and events within that business.

- Communicates with customers, gathers their requirements, and discusses package choices and changes.
- Handles requests for a custom package or service to be added to the customer's package, agreeing on the details and physical event location with the customer.
- Reviews booking requests, updates their status, and manages event scheduling. Accepting a request for processing does not itself reserve a date or confirm a booking.

## Customer

Customers browse packages and services. They discuss their event with the admin, including custom package requirements, service additions, and the physical event location. They can follow the status and progress of their own booking request and conversations.

## Super Admin

Super Admins sign in with the saved `super_admin` role to open `/app/platform`. The dashboard uses sample records and stores simulated approvals and restrictions in the browser. The platform API grants read access to the registered-business directory. Live approval and suspension require decisions about authority, eligibility, and effects on the business.

## Account boundaries

Signing in proves who a person is. The server checks the saved account role, organizer membership, and record ownership for workspace access. Connecting another sign-in method preserves the account and its permissions. Matching email addresses do not automatically combine accounts. Customers cannot change their own role.

The [product scope](product.md#product-scope) governs quotation, confirmation, and other business rules beyond these responsibilities.
