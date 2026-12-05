# Identity and responsibilities

SALIKHA has customer, organizer admin, and platform Super Admin access. Public registration creates a customer account. The saved account roles are `customer`, `admin`, and `super_admin`.

This reference describes how the roles should work. Some workflows are still planned; the [current implementation](product.md#current-implementation) records what is available today.

## Admin

An organizer can have one owner and several admins. The account buying Starter receives a pending owner membership. Confirmed payment activates the owner, who can finish business setup and use the same organizer tools as an admin. Existing admin memberships continue to grant access. Owners and admins can also use the customer workspace with the same sign-in.

- Communicates with customers, gathers their requirements, and discusses package choices and changes.
- Handles requests for a custom package or service to be added to the customer's package, agreeing on the details and physical event location with the customer.
- Reviews booking requests, updates their status, and manages event scheduling. Accepting a request for processing does not itself reserve a date or confirm a booking.

## Customer

Customers browse packages and services. They discuss their event with the admin, including custom package requirements, service additions, and the physical event location. They can follow the status and progress of their own booking request and conversations.

## Super Admin

Super Admins sign in with the saved `super_admin` role to open `/app/platform`. They can read registered organizer profiles, storefront publication status, and saved subscription plans and expiry. Verification, approval, storefront publication changes, suspension, case handling, manual plan changes, and a platform audit log are unavailable. Live approval and suspension require decisions about authority, eligibility, and effects on the business.

## Account boundaries

Signing in proves who a person is. The server checks organizer membership for business operations, customer record ownership for personal operations, and the saved role for platform access. The workspace switch stores the preferred landing mode for the signed-in account in the local browser. Organizer mode opens the workspace picker, which lists each business where the account is an admin or activated owner. The card shows the role held in that business. Connecting another sign-in method preserves the account and its permissions. Matching email addresses do not automatically combine accounts.

The [product scope](product.md#product-scope) governs quotation, confirmation, and other business rules beyond these responsibilities.
