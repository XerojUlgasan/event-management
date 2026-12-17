# Booking requests and event planning

## Customers

Review a request in **My events** or open **Event details** in Messages.

- **Original request** shows what you submitted. If you requested 22 guests and later agreed to 30, the original count stays at 22.
- **Agreed details** shows the changes the organizer recorded. A cleared date appears as **Not provided**. If the organizer leaves a field unchanged, the event summary uses the original value.
- **Customer Requirements**, **Checklist**, and **Event Timeline** in Messages show items the organizer shared with you. Reopen **Event details** to see the latest saved changes.
- **Requested days** are separate event days. Choose two dates only if you want both days. Leave dates blank if you don't know them yet, or select the flexible option to describe a preference. You can add missing times later. For an overnight event, select the next-day option.
- **Operational schedule** shows whether a day was scheduled, moved, postponed or cancelled. A quote leaves the calendar unchanged. When the organizer confirms your booking, all agreed days appear on the schedule together.

Hours appear once every requested day has a start and end time. A three-hour evening and a two-hour afternoon four days later total five hours.

When booking through the assistant, finish any missing details and check the review. If you correct a detail, check the revised review before giving permission to submit.

## Organizers

Open the customer's conversation in **Messages** and select **Event details**.

1. In **Overview**, compare the customer's preferences with the agreed details. Use **Edit agreed details** to record changes without overwriting the request. A guest count above the package maximum raises an advisory. Choose **Set follow-up** for the next action or **Add consultation** for a call or site visit. Each inquiry has one current follow-up.
2. In **Planning**, select a day. Choose quick start and end times, type exact times or set the end by duration. Check the next-day indicator for an overnight event. Set both times to check crew availability. Each day needs a venue or service check only when that day includes the arrangement. A package applies across all event days. Its included catalog services start on every day and you can edit or remove them independently. Enter whole hours for each service, or leave hours open; package inclusions cover all planned hours. Removing the last venue or service from a day removes its check. Adding it back requires a fresh check. The customer's original preferences remain in **Overview**.
3. In **Quotes**, review the charges calculated from Planning. Each day shows its subtotal even when collapsed. Open a day to see the charges and adjustments that make up that subtotal. **One-time charges** lists the package, services shared across days, and booking or multi-day adjustments. Items covering only some days name those days. Add the daily subtotals and one-time charges to get the quote total. Each catalog venue is charged at its fixed rate for each assigned day. Standalone services combine hours across their assigned days. Hourly services charge by the hour. Fixed-price services charge their base rate plus any hours beyond their allowance. The package covers its included services for all planned hours. Set missing catalog prices or enter missing whole hours in Planning before sending.
4. Add fees or discounts for selected days or for the whole booking. Each adjustment applies once, even when it covers several days. Add a separate adjustment for each day if it should be charged per day. Save a private draft or send the quote for the agreed days. The first quote uses current catalog rates. Revisions keep the last sent rates for existing charges and use current catalog rates for new charges. Organizers and customers can open older versions and expand a day to see the agreed date, details and original amounts.
5. In **Booking**, open any unfinished day to fix it. Compare the agreed budget with the latest issued quote and select **Budget reviewed**. An active owner or authorized organizer admin can confirm all agreed days together once the checks, quote and budget review are current. Confirmation pins the issued quote and its prices, schedules the days, and carries the open follow-up into the event handoff. To move a scheduled day, verify the checks for the replacement day's times and arrangements.

Without a package, venue or service, Planning and Quotes show **No planning and quotations**. Overview and history remain available.

Customers receive agreed changes, appointment updates, closure updates and confirmation in Messages. Check notes, consultation decisions, staff history, evidence from earlier confirmations and delivery tasks stay private.

## Event preparation

Business owners and admins can open preparation once a booking is confirmed in Messages or has an **Accepted** status. In **Messages**, open **Event details**, select **Booking**, and choose **Open preparation**. In **Schedule**, select a scheduled event to open that day's timeline directly. **Back to booking** returns to the Booking tab in Messages.

- **Checklist** is shared across the booking. Select **Add task** or open a task to edit it. Tick or clear its checkbox to save immediately. Delivery tasks in the original handoff stay separate.
- **Customer Requirements** tracks items received outside SALIKHA. Tick a requirement to record the current time under **Received at**. Clear its checkbox to reopen it and clear the receipt time.
- **Event Timeline** shows one scheduled day at a time. Select **Add activity** to enter a planned time. Tick an activity to record the current time under **Time finished**. Clear its checkbox to reopen it and clear the finish time. The scheduled time stays in place.

Both booking lists work before any day is scheduled. They show the earliest deadlines first and undated items last. Optional items can be overdue, but only unfinished required items count toward the remaining required work. Times use the booking's time zone.

Items start private. Use **Show to customer** when adding or editing an item, or switch **Customer view** on its row to save visibility immediately. Shared requirements and activities include their descriptions. Notes stay private.

### Share an event day with staff

On the selected day’s **Event Timeline**, choose **Create & copy staff link**. Use **Copy staff link** to share the same link again. If the browser cannot copy it, select the displayed link and copy it manually.

Anyone with the active link can open that day’s timeline without signing in and complete or reopen its activities. Staff and organizers see the same saved finish times. Use the **Manage staff link** menu to replace or delete the link. Either action immediately ends access through the previous link and preserves progress. Moving or cancelling a day ends its link’s access. A replacement day needs its own link.

The upgrade invalidates previously shared staff links and preserves saved activities and finish times. Use **Create & copy staff link** on each day you still want to share, then send the new URL to staff.

Pause API traffic for the upgrade. Apply the token migration and deploy the updated Node or Edge API before resuming traffic. Share URLs use the first origin in `WEB_ORIGIN`.
