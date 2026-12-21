import type { Meta, StoryObj } from "@storybook/react-vite";
import { DatePicker } from "@event-management/ui";

const meta = {
  title: "Molecules/DatePicker",
  component: DatePicker,
  args: {
    label: "Event date",
    today: "2026-12-21",
    defaultDate: "2026-12-22",
  },
} satisfies Meta<typeof DatePicker>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Calendar: Story = { args: { presentation: "inline" } };

export const FutureDates: Story = {
  args: {
    presentation: "disclosure",
    min: "2026-12-22",
    defaultDate: "",
  },
};

export const OptionalEndDate: Story = {
  args: {
    label: "End date",
    presentation: "disclosure",
    clearable: true,
  },
};
