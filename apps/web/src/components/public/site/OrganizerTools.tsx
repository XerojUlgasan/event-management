import { Icon, Tabs } from "@event-management/ui";
import { useState } from "react";

const tools = [
  {
    id: "storefront",
    icon: "storefront",
    title: "Your storefront",
    description:
      "Show your packages, services, venues, and past events on one page clients can browse.",
    caption: "Storefront preview",
    Preview: Storefront,
  },
  {
    id: "inquiries",
    icon: "message",
    title: "Client inquiries",
    description:
      "Read the event details alongside the conversation. Ask follow-up questions in the same thread.",
    caption: "Sample inquiry",
    Preview: Inquiry,
  },
  {
    id: "quotes",
    icon: "note",
    title: "Quotations",
    description:
      "Send an itemized quote so clients can review the total and see what’s included.",
    caption: "Sample quotation",
    Preview: Quotation,
  },
  {
    id: "schedule",
    icon: "calendar",
    title: "Event schedule",
    description:
      "After the client accepts, confirm the booking and see it on your schedule.",
    caption: "Sample schedule",
    Preview: Schedule,
  },
] as const;

const tabs = tools.map(({ id, icon, title, description }) => ({
  value: id,
  id: "tool-" + id,
  panelId: "example-" + id,
  label: (
    <>
      <Icon name={icon} size={24} />
      <span>
        {title}
        <small aria-hidden="true">{description}</small>
      </span>
      <Icon name="chevron" className="tour-chevron" />
    </>
  ),
}));

export function OrganizerTools() {
  const [active, setActive] = useState<string>(tools[0].id);

  const selected = tools.find((tool) => tool.id === active) ?? tools[0];

  return (
    <section
      className="organizer-tour salikha-wrap"
      aria-labelledby="tour-heading"
    >
      <div className="tour-menu">
        <h2 id="tour-heading">Inside your workspace</h2>
        <Tabs
          className="tour-tabs"
          role="tablist"
          aria-label="Organizer tools"
          items={tabs}
          active={active}
          onChange={setActive}
          onKeyDown={(event) => {
            // The desktop list also responds to vertical arrows.
            if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;

            event.preventDefault();
            const buttons =
              event.currentTarget.querySelectorAll<HTMLButtonElement>(
                '[role="tab"]',
              );
            const step = event.key === "ArrowDown" ? 1 : -1;
            const next =
              buttons[
                (tools.indexOf(selected) + step + tools.length) % tools.length
              ];
            next?.focus();
            next?.click();
          }}
        />
        <p className="tour-description" aria-live="polite">
          {selected.description}
        </p>
      </div>
      <div className="tour-stage">
        {tools.map(({ id, caption, Preview }) => (
          <div
            className="tour-sample"
            role="tabpanel"
            id={"example-" + id}
            key={id}
            tabIndex={0}
            aria-labelledby={"tool-" + id}
            hidden={active !== id}
          >
            <div className="tour-strip">
              <i />
              <i />
              <i />
              <span>{caption}</span>
            </div>
            <Preview />
          </div>
        ))}
      </div>
    </section>
  );
}

function Storefront() {
  return (
    <>
      <div className="tour-shop">
        <img
          width="900"
          height="601"
          src="/images/wedding.jpg"
          alt="Flower arrangements and gold chairs at a garden reception"
        />
        <div>
          <Icon name="spark" />
          <strong>Amihan Events</strong>
          <span>Quezon City</span>
        </div>
      </div>
      <div className="tour-tiles">
        <figure>
          <img
            loading="lazy"
            width="1280"
            height="1920"
            src="/images/catalog-greenery.jpg"
            alt=""
          />
          <figcaption>Garden wedding</figcaption>
        </figure>
        <figure>
          <img
            loading="lazy"
            width="970"
            height="1455"
            src="/images/organizer-party.jpg"
            alt=""
          />
          <figcaption>Birthday party</figcaption>
        </figure>
        <figure>
          <img
            loading="lazy"
            width="1152"
            height="768"
            src="/images/organizer-toast.jpg"
            alt=""
          />
          <figcaption>Private dinner</figcaption>
        </figure>
      </div>
    </>
  );
}

function Reception({ photo = false }: { photo?: boolean }) {
  return (
    <div className="tour-heading">
      {photo && (
        <img
          loading="lazy"
          width="1600"
          height="1067"
          src="/images/hero.jpg"
          alt=""
        />
      )}
      <div>
        <b>Wedding reception</b>
        <p>June 14, 2027 · 120 guests</p>
      </div>
    </div>
  );
}

function Inquiry() {
  return (
    <div className="tour-content">
      <Reception photo />
      <p className="tour-message">
        Hi! We love your garden wedding setup. Is June 14 still available?
      </p>
      <p className="tour-message tour-reply">
        Yes, we can accommodate 120 guests. Would you like flowers for each
        table?
      </p>
    </div>
  );
}

function Quotation() {
  return (
    <div className="tour-content">
      <Reception />
      <dl>
        <div>
          <dt>Garden wedding package</dt>
          <dd>₱75,000</dd>
        </div>
        <div>
          <dt>Table arrangements</dt>
          <dd>₱12,000</dd>
        </div>
        <div>
          <dt>Total</dt>
          <dd>₱87,000</dd>
        </div>
      </dl>
    </div>
  );
}

function Schedule() {
  return (
    <div className="tour-content">
      <div className="tour-heading">
        <b>June 2027</b>
      </div>
      <div className="tour-days">
        {["M", "T", "W", "T", "F", "S", "S"].map((day, i) => (
          <span key={i}>
            {day}
            <b>{14 + i}</b>
          </span>
        ))}
      </div>
      <div className="tour-event">
        <b>Wedding reception</b>
        <p>4 – 9 pm · 120 guests</p>
      </div>
    </div>
  );
}
