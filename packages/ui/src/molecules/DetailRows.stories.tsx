import type { Meta, StoryObj } from "@storybook/react-vite";
import { DetailRows } from "@event-management/ui";

const meta = {
  title: "Catalog/DetailRows",
  component: DetailRows,
  parameters: { layout: "padded" },
  args: {
    items: [
      { id: "setup", label: "Setup before event", value: "90 minutes" },
      { id: "cleanup", label: "Cleanup after event", value: "60 minutes" },
      { id: "overtime", label: "Overtime", value: "₱4,500 per hour" },
    ],
  },
} satisfies Meta<typeof DetailRows>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};
