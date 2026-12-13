# Booking requests and event planning

## Customers

Review a request in **My events** or open **Event details** in Messages.

- **Original request** shows what you submitted. If you requested 22 guests and later agreed to 30, the original count stays at 22.
- **Agreed details** shows the changes the organizer recorded. A cleared date appears as **Not provided**. If the organizer leaves a field unchanged, the event summary uses the original value.
- **Requested days** are separate event days. Choose two dates only if you want both days. Leave dates blank if you don't know them yet, or select the flexible option to describe a preference. You can add missing times later. For an overnight event, select the next-day option.
- **Operational schedule** shows whether a day was scheduled, moved or cancelled. Only scheduled days reserve time. A quotation or booking confirmation alone leaves the calendar unchanged.

Hours appear once every requested day has a start and end time. A three-hour evening and a two-hour afternoon four days later total five hours.

When booking through the assistant, finish any missing details and check the review. If you correct a detail, check the revised review before giving permission to submit.

## Organizers

Open the customer's conversation in **Messages** and select **Event details**.

1. **Overview** shows the current plan and the original request. A guest count above the package maximum raises an advisory. A count equal to the maximum fits.
2. In **Planning**, record the details you agreed on. Check **Date and crew**, **Venue and setup**, and **Services and budget** separately. **Review needed** means a detail changed since the last check. Compare the previously checked values with the current plan before rechecking.
3. Choose **Add consultation** for each new call or visit. Use the controls on the individual appointment to move it, cancel it or record an outcome. There is one current follow-up per inquiry. Review the warning before replacing it.
4. In **Quotes**, where available, compare requested services with the offer. Withdrawing an offer leaves the customer's selection, hours and notes intact. Each issued version keeps its own event details, charges and terms.
5. In **Booking**, review the exact quotation version and amount. The business owner sets who can confirm and what evidence is required. Confirmation carries the open follow-up and any added delivery tasks into the event handoff.

Customers receive agreed changes, appointment updates, closure updates and confirmation in Messages. Check notes, consultation decisions, staff history, confirmation evidence and delivery tasks stay private.

## Event preparation

Business owners and admins can open preparation once a booking is confirmed in Messages or has an **Accepted** status. In **Messages**, open **Event details**, select **Booking**, and choose **Open preparation**. In **Schedule**, select a scheduled event to open that day's timeline directly. **Back to booking** returns to the Booking tab in Messages.

- **Checklist** is shared across the booking. Select **Add task** or open a task to edit it. Tick or clear its checkbox to save immediately. Delivery tasks in the original handoff stay separate.
- **Customer Requirements** tracks items received outside SALIKHA. Tick a requirement to record the current time under **Received at**. Clear its checkbox to reopen it and clear the receipt time.
- **Event Timeline** shows one scheduled day at a time. Select **Add activity** to enter a planned time. Tick an activity to record the current time under **Time finished**. Clear its checkbox to reopen it and clear the finish time. The scheduled time stays in place.

Both booking lists work before any day is scheduled. They show the earliest deadlines first and undated items last. Optional items can be overdue, but only unfinished required items count toward the remaining required work. Times use the booking's time zone.

### Share an event day with staff

On the selected day’s **Event Timeline**, choose **Create & copy staff link**. Use **Copy staff link** to share the same link again. If the browser cannot copy it, select the displayed link and copy it manually.

Anyone with the active link can open that day’s timeline without signing in and complete or reopen its activities. Staff and organizers see the same saved finish times. Use the **Manage staff link** menu to replace or delete the link. Either action immediately ends access through the previous link and preserves progress. Moving or cancelling a day ends its link’s access. A replacement day needs its own link.

The API requires a dedicated server-side `STAFF_TIMELINE_SIGNING_SECRET` of at least 32 bytes for staff sharing. Generate it with `openssl rand -hex 32` and configure it for the serving Node or Supabase Edge environment. For the Supabase deployment workflow, set it in GitHub’s **Edge Functions** environment. The first origin in `WEB_ORIGIN` is used for share URLs. Apply the database migration before deploying the API. Keep the same signing secret across API instances and releases. Rotating it invalidates previously copied URLs, and organizers can copy again to get working links.
