import type { Meta, StoryObj } from "@storybook/react-vite";
import { Badge, Button, ListingCard } from "@event-management/ui";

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

type Story = StoryObj<typeof meta>;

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
