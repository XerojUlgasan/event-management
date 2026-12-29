import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  Button,
  CheckoutPlanPicker,
  CheckoutShell,
  PriceSummaryCard,
} from "@event-management/ui";

const meta = {
  title: "Templates/CheckoutShell",
  component: CheckoutShell,
  parameters: { layout: "fullscreen" },
  args: {
    brand: "SALIKHA",
    navigation: "Workspaces",
    title: "Set up your workspace",
    children: null,
  },
} satisfies Meta<typeof CheckoutShell>;

export default meta;

type Story = StoryObj<typeof meta>;

const plans = [
  {
    code: "starter",
    name: "Starter",
    price: "₱499.50 / month",
    benefits: ["Public storefront", "Customer inquiries"],
  },
  {
    code: "example",
    name: "Example",
    price: "₱299 / month",
    benefits: ["Public storefront"],
  },
];

function Options({ busy = false }: { busy?: boolean }) {
  const [value, select] = useState(plans[0].code);

  const selected = plans.find((p) => p.code === value)!;

  return (
    <CheckoutShell
      {...meta.args}
      summary={
        <PriceSummaryCard
          title="Order summary"
          items={[{ id: "plan", label: "Plan", value: selected.name }]}
          total={{ label: "Price", value: selected.price }}
          action={
            <Button pending={busy}>{busy ? "Saving…" : "Continue"}</Button>
          }
        />
      }
    >
      <CheckoutPlanPicker
        plans={plans}
        value={value}
        onChange={select}
        disabled={busy}
        empty="No plans available."
      />
    </CheckoutShell>
  );
}

export const ChoosePlan: Story = { render: () => <Options /> };

export const Saving: Story = { render: () => <Options busy /> };

export const Unavailable: Story = {
  args: {
    children: (
      <CheckoutPlanPicker
        plans={[]}
        onChange={() => {}}
        empty={<p role="alert">No plans are available right now.</p>}
      />
    ),
  },
};
