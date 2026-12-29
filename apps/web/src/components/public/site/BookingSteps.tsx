import { useState } from "react";
import { Icon, Tabs } from "@event-management/ui";
import type { LandingEntry } from "../../../lib/services/catalog/landing-preview";

const steps = [
  {
    label: "Inquiry",
    status: "Received",
    home: "A client sends event details. The organizer can ask questions and keep the conversation with the request.",
    shop: "Tell us about your event, your dates and how many guests you expect. We’ll review your request.",
  },
  {
    label: "Quotation",
    status: "For review",
    home: "The organizer sends an itemized quote. The client can ask for changes or accept the terms.",
    shop: "Review the quote we send you. Ask about changes or check what’s included before you accept.",
  },
  {
    label: "Schedule",
    status: "Scheduled",
    home: "After the client accepts the quote, the organizer confirms the booking. Both can follow the schedule.",
    shop: "Once we confirm your booking, follow your event details and updates in Salikha.",
  },
];

const tabs = steps.map(({ label }) => ({
  label,
  value: label,
  id: `step-${label}`,
  panelId: `sample-${label}`,
}));

export function BookingSteps({
  sample,
  storefront,
}: {
  sample?: LandingEntry;
  storefront: boolean;
}) {
  const [active, setActive] = useState(steps[0].label);
  const rows = [
    [
      ["Guests", sample?.guests ?? 50],
      ["Request", sample ? "Package details" : "Custom event"],
    ],
    [
      ["Estimate", sample?.price ?? "₱45,000"],
      ["Includes", sample?.detail ?? "50 guests"],
    ],
    [
      ["Event date", "15 May 2027"],
      ["Status", "Confirmed"],
    ],
  ];

  return (
    <section
      id="how-it-works"
      className="landing-steps"
      aria-labelledby="steps-title"
    >
      <div className="salikha-wrap">
        <div>
          <h2 id="steps-title">How it works</h2>
          <Tabs
            role="tablist"
            aria-label="Booking steps"
            items={tabs}
            active={active}
            onChange={setActive}
          />
          <p aria-live="polite">
            {
              steps.find((step) => step.label === active)?.[
                storefront ? "shop" : "home"
              ]
            }
          </p>
          <a
            className="landing-link"
            href={storefront ? "#custom-event" : "/for-organizers"}
          >
            {storefront ? "Plan a custom event" : "Explore organizer tools"}{" "}
            <Icon name="arrowUpRight" size={18} />
          </a>
        </div>
        {steps.map(({ label, status }, i) => (
          <div
            key={label}
            className="landing-sample"
            role="tabpanel"
            id={`sample-${label}`}
            aria-labelledby={`step-${label}`}
            hidden={label !== active}
            tabIndex={0}
          >
            <div>
              Sample {label.toLowerCase()} <span>{status}</span>
            </div>
            <h3>{sample?.name ?? "Garden wedding reception"}</h3>
            {sample?.organizer}
            <dl>
              {rows[i].map(([term, value]) => (
                <div key={term}>
                  <dt>{term}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </section>
  );
}
