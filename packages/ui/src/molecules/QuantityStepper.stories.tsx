import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { QuantityStepper } from "@event-management/ui";

const meta = {
  title: "Catalog/QuantityStepper",
  component: QuantityStepper,
  args: { value: 0, label: "Extra guests", onChange: () => {} },
  render: function Interactive(args) {
    const [value, setValue] = useState(args.value);

    return <QuantityStepper {...args} value={value} onChange={setValue} />;
  },
} satisfies Meta<typeof QuantityStepper>;

export default meta;

type Story = StoryObj<typeof meta>;

export const AtMinimum: Story = {};

export const Guests: Story = {
  args: { value: 100, min: 1, max: 180, label: "Guests" },
};

export const HalfHours: Story = {
  args: { value: 3.5, min: 1, max: 8, step: 0.5, label: "Hours" },
};

export const AtMaximum: Story = { args: { value: 5, max: 5 } };

export const Disabled: Story = { args: { disabled: true } };
