import type { Meta, StoryObj } from "@storybook/react-vite";
import { TimePicker } from "@event-management/ui";

const meta = {
  title: "Molecules/TimePicker",
  component: TimePicker,
  args: {
    label: "Start time (Asia/Manila)",
    name: "start",
    choices: ["09:00", "12:00", "15:00", "18:00"],
    defaultTime: "18:00",
  },
} satisfies Meta<typeof TimePicker>;

export default meta;

type Story = StoryObj<typeof meta>;

export const QuickChoice: Story = {};

export const ExactTime: Story = {
  args: { defaultTime: "18:30" },
};

export const ReadOnly: Story = {
  args: { readOnly: true },
};
