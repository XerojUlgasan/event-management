import type { Meta, StoryObj } from "@storybook/react-vite";
import { MetaInline } from "@event-management/ui";

const meta = {
  title: "Catalog/MetaInline",
  component: MetaInline,
  parameters: { layout: "padded" },
  args: {
    items: [
      { id: "guests", icon: "users", label: "Up to 100 guests" },
      { id: "duration", icon: "clock", label: "4 hours" },
    ],
  },
} satisfies Meta<typeof MetaInline>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Wrapping: Story = {
  args: {
    items: [
      { id: "place", icon: "location", label: "18 Magnolia Avenue, Cebu City" },
      { id: "guests", icon: "users", label: "Up to 180 guests" },
      { id: "duration", icon: "clock", label: "5 hours included" },
      { id: "notice", icon: "calendar", label: "7 days’ notice" },
    ],
  },
};
