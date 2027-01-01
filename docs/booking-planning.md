# Booking requests and event planning

## Planned venue arrangements and scheduled changes

The following behavior is planned for #261 and is not yet live.

- For each day, a customer will be able to select an organizer's catalog venue, provide their own venue, or ask for help finding one. A customer-provided venue needs a name and address. Instructions are optional. These details stay private to the booking and authorized views, not public catalog pages, list previews, notifications, or emails.
- A customer-provided venue or help request will add no catalog venue fee, venue overtime, or catalog slot. Applicable package and service charges remain. The organizer must resolve every help request in Planning by selecting an eligible catalog venue or recording the customer's venue before manual or automatic booking confirmation.
- Customers will be able to edit eligible requested days from **My events** or **Event details** in Messages. A real venue change clears that day's planning confirmation and makes the sent quotation outdated, even if the price is unchanged. The customer must accept the revised quotation again. The prior quotation's details and responses remain readable. Saving the same details keeps the confirmation and quotation valid.
- For a scheduled day, a customer will propose a venue or service change for organizer review. The live plan stays in place until approval, and only one request of any kind may be pending per day. A service proposal may combine additions, updates, and removals. The organizer approves or declines the whole set. If any operation cannot be applied, none is applied. A decline leaves the plan and quotation unchanged.
- An approved venue or service change updates the scheduled day, keeps the booking status, and makes the sent quotation outdated. Both parties can review the original proposal and decision in history, including names and values preserved after a later rename or removal. Approval changes the event plan immediately. It does not replace the agreed prices. Any revised pricing follows the usual quotation acceptance and confirmation process.
- A customer changing only the date of a requested day keeps the same day and its arrangements. An organizer move or approved scheduled reschedule creates a linked replacement day that carries the arrangements and selections forward. The original remains in history. Reschedule approval still requires an availability check.

## Customers

Give each event day a specific date. Choose that day's venue, package and services from the catalog. You can leave selections, guest counts and times open until you know them. For an overnight event, use the next-day option when entering times.

Open **My events** or **Event details** in Messages to see each day's details and schedule. A package or service can appear on more than one day. Each day has its own schedule status. For example, Friday can be scheduled while Saturday is still in planning.

Select a day to see its details. The three-dot menu opens booking details and the shared quotation. A quotation covers the booking and shows the charges for each day. Older versions retain their quoted names and prices.

If an event day is declined, cancelled, moved, or postponed, a sent quotation covering that day becomes **Outdated** and can no longer be answered. This is separate from a quote expiring when its validity period ends. Its history remains available, including its original prices and any response. The organizer can send a new quotation for the remaining requested and scheduled days.

Use the pencil on a confirmed day to request a new date or cancellation. The day stays booked while the organizer reviews the request. Open the three-dot menu to see the pending request. Each day can have one pending request at a time.


## Organizers

Open **Change requests** to review pending requests. On desktop, the first request appears on the right. Select another card to review it beside the list. On a phone, tap a request to expand it. Compare the dates, then choose **Approve reschedule**, **Approve cancellation** or **Decline**. Confirm the decision or go back. Customers can see the reason you give when declining. For a reschedule request, approval keeps the original venue, package and services. Before approving a move, verify availability for the new date, crew, venue and services. Approval releases the original slot and confirms the replacement day or records the cancellation. Declining keeps the original schedule. Cancelling the final active day cancels the booking. Other days keep their own schedules. Review past decisions in **History**.

Open the customer's conversation in **Messages** and select **Event details**.

1. In **Overview**, review the inquiry and the customer's stated budget. **Set follow-up** records the current next action. **Add consultation** schedules a call or site visit.
2. In **Planning**, edit and save each requested day's date, times, guest count, setup, and catalog selections. For an overnight event, enter the end time on the next day. Use **Use private package** to reuse the booking's private package on another day.
3. Confirm or decline each requested day. A day needs valid start and end times and an available package, venue, or service before it can be confirmed. Editing the plan clears that day's confirmation. Saving the same plan keeps it. You can decline a requested day with incomplete times. Give a reason of up to 500 characters when declining. The customer sees the declined date and the reason. Declining the last open day declines the booking and sends a single booking update.
4. In **Quotes**, review one section per requested or scheduled day. A package sets the service time limit for its included and optional services on that day. Purchased package hours extend that limit. Each service keeps its own included time and overtime rate, and the customer or organizer chooses any extra service hours separately. Use **Add fee** or **Add discount** for day-specific adjustments. A scheduled day starts at its agreed prices, including fees and discounts. Changes to the catalog alone leave those amounts in place. When a day moves, unchanged selections, fees, and discounts carry forward. Changed or newly selected items use their current price, and removed selections drop out of the quote.
5. Save the draft privately and send one quotation for the whole booking. Confirm every requested day before sending. Review every section and set the validity period and down payment for the combined total. A declined, cancelled, moved, or postponed day stays in the booking's history and is excluded from the offer. Changing a requested day’s date, times, notes, or arrangements, changing a private package used on a requested day, or adding a requested day makes the sent quotation outdated, even if the customer has already accepted it. Saving the same plan leaves the quotation valid. The outdated version keeps its original prices and response, and the customer needs to accept a new version.
6. The customer accepts the quotation once. If a down payment is required, the customer pays the amount still due through Xendit by the quotation deadline. Once the payment is verified, the organizer can choose **Confirm booking** to schedule all requested days. If the organizer enabled automatic confirmation, Clemora confirms when the accepted quotation is current, the deposit is covered, and the planning checks pass. Scheduled days keep their previous agreed prices until the customer accepts the new version and the organizer confirms it. The customer can withdraw acceptance until the organizer confirms that version. A customer decline leaves any scheduled days on their agreed version.

Quote and booking history retain each accepted version. Planning confirmation means the organizer can deliver a requested day. The booking confirmation schedules the days and sends one booking update. When sending a revision, choose **Apply previous down payment** to credit earlier verified payments on the same booking. The credited amount reduces the deposit due and the remaining balance. The original payment stays in the booking history. An overpayment is flagged for organizer review. Staff notes and internal reviews stay private. Moving a scheduled or postponed day confirms the replacement schedule and keeps the original day's history.

Postponed days remain visible in Planning and stay outside the quotation and schedule until moved to a replacement date. Cancelling the booking ends all requested, scheduled, and postponed days together.

## Quotation deployment

Deployment note: Removing quotation Terms requires a coordinated database and API rollout. Older API instances still read or write the removed column, and previously opened browser tabs may submit the retired field. Replace those instances and reload open tabs as part of the rollout; the strict API does not accept the old field.

## Event preparation

Business owners and admins can open preparation once at least one day is confirmed in Messages or the booking has an **Accepted** status. In **Messages**, open **Event details**, select **Booking**, and choose **Open preparation**. In **Schedule**, select a scheduled event to open that day's timeline directly. **Back to booking** returns to the Booking tab in Messages.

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
