import type { Meta, StoryObj } from "@storybook/react-vite";
import { CatalogHeadline } from "@event-management/ui";

const meta = {
  title: "Catalog/CatalogHeadline",
  component: CatalogHeadline,
  parameters: { layout: "padded" },
  args: { eyebrow: "18th birthday package", title: "Classic Debut" },
} satisfies Meta<typeof CatalogHeadline>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Package: Story = {};

export const Venue: Story = {
  args: { eyebrow: "Event venue", title: "The Grand Ballroom" },
};

export const SectionHeading: Story = {
  args: { eyebrow: undefined, title: "What’s included", level: 2 },
};

export const ExplicitAccent: Story = {
  args: {
    eyebrow: "Catering service",
    title: "Harvest Grazing Table",
    accent: "Grazing Table",
    level: 2,
  },
};
