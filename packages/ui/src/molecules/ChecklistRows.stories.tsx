import type { Meta, StoryObj } from "@storybook/react-vite";
import { ChecklistRows } from "@event-management/ui";

const meta = {
  title: "Catalog/ChecklistRows",
  component: ChecklistRows,
  parameters: { layout: "padded" },
  args: {
    "aria-label": "What’s included",
    items: [
      {
        id: "venue",
        title: "The Grand Ballroom",
        href: "#venue",
        detail: "Optional venue",
      },
      {
        id: "food",
        title: "Dinner catering",
        href: "#food",
        detail: "100 guests",
      },
      { id: "host", title: "Event host", href: "#host", detail: "1 host" },
      { id: "chairs", title: "Banquet chairs", detail: "100 chairs" },
    ],
  },
} satisfies Meta<typeof ChecklistRows>;

export default meta;

type Story = StoryObj<typeof meta>;

const excluded = ["Fireworks", "Corkage", "Overtime"].map((title) => ({
  id: title,
  title,
}));

export const Included: Story = {};

export const Compact: Story = { args: { variant: "compact" } };

export const ExcludedRows: Story = {
  args: { items: excluded, tone: "excluded", variant: "compact" },
};

export const ExcludedInline: Story = {
  args: { items: excluded, tone: "excluded", variant: "inline" },
};
