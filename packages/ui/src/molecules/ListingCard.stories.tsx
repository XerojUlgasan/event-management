import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import {
  Badge,
  Button,
  Dialog,
  ListingCard,
  type ListingCardProps,
} from "@event-management/ui";

const meta = {
  title: "Molecules/ListingCard",
  component: ListingCard,
  args: {
    title: "Garden Hall",
    eyebrow: "Davao Events",
    metadata: (
      <>
        <span>Davao City</span>
        <span>Up to 120 guests</span>
      </>
    ),
  },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 420 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ListingCard>;

export default meta;

type Story = StoryObj<{
  [Key in keyof ListingCardProps]?: ListingCardProps[Key];
}>;

export const LinkedListing: Story = {
  args: {
    variant: "catalog",
    link: { href: "#garden-hall", cue: "View venue ↗" },
  },
};

export const PreviewButton: Story = {
  args: {
    description: "An outdoor event venue with a covered reception area.",
    actions: <Button variant="secondary">View venue</Button>,
  },
};

export const WholeCardPreview: Story = {
  render: () => {
    const [open, setOpen] = useState(false);

    return (
      <>
        <ListingCard
          title="Garden Hall"
          eyebrow="Event venue"
          metadata="Up to 120 guests"
          preview={{ label: "Open Garden Hall", onClick: () => setOpen(true) }}
        />
        {open && (
          <Dialog title="Garden Hall" onClose={() => setOpen(false)}>
            An outdoor event venue with a covered reception area.
          </Dialog>
        )}
      </>
    );
  },
};

export const SelectableListing: Story = {
  render: () => {
    const [selected, setSelected] = useState(false);

    return (
      <>
        <ListingCard
          title="Garden Events"
          icon="users"
          metadata="Davao City"
          selection={{
            label: "Choose Garden Events",
            onClick: () => setSelected(true),
          }}
        />
        <p role="status">{selected ? "Garden Events selected" : ""}</p>
      </>
    );
  },
};

export const NarrowManagementCard: Story = {
  decorators: [
    (Story) => (
      <div style={{ width: "min(100%, 240px)" }}>
        <Story />
      </div>
    ),
  ],
  args: {
    title: "Garden Hall and Waterfront Reception Pavilion",
    badge: <Badge tone="success">Published</Badge>,
    link: { href: "#garden-hall" },
    actions: (
      <>
        <Button variant="secondary">Edit</Button>
        <Button variant="secondary">Archive</Button>
      </>
    ),
  },
};
