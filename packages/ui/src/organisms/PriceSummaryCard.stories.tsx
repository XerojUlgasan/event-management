import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  Button,
  PriceSummaryCard,
  PriceSummaryRow,
  QuantityStepper,
} from "@event-management/ui";

const meta = {
  title: "Catalog/PriceSummaryCard",
  component: PriceSummaryCard,
  parameters: { layout: "padded" },
  args: { title: "Optional add-ons" },
} satisfies Meta<typeof PriceSummaryCard>;

export default meta;

type Story = StoryObj<typeof meta>;

const peso = (value: number) => `₱${value.toLocaleString("en-PH")}`;

function Estimate() {
  const [guests, setGuests] = useState(0);
  const [hours, setHours] = useState(0);
  const addOns = guests * 850 + hours * 4000;

  return (
    <div className="ui-catalog-theme" style={{ maxWidth: 495 }}>
      <PriceSummaryCard
        title="Optional add-ons"
        items={[
          { id: "base", label: "Base price", value: peso(85000) },
          { id: "addons", label: "Add-ons", value: peso(addOns) },
        ]}
        total={{ label: "Estimated total", value: peso(85000 + addOns) }}
        action={<Button>Inquire with this estimate</Button>}
      >
        <PriceSummaryRow label="Extra guest" hint="₱850 per guest">
          <QuantityStepper
            label="Extra guests"
            value={guests}
            onChange={setGuests}
          />
        </PriceSummaryRow>
        <PriceSummaryRow label="Extra hour" hint="₱4,000 per hour">
          <QuantityStepper
            label="Extra hours"
            value={hours}
            max={8}
            onChange={setHours}
          />
        </PriceSummaryRow>
      </PriceSummaryCard>
    </div>
  );
}

export const AddOns: Story = { render: () => <Estimate /> };

export const TotalOnly: Story = {
  args: {
    title: "Estimate your total",
    note: "100 guests × ₱650",
    total: { label: "Estimated total", value: "₱65,000" },
  },
};
