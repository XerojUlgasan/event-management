import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { SectionNav } from "@event-management/ui";

const meta = {
  title: "Catalog/SectionNav",
  component: SectionNav,
  parameters: { layout: "fullscreen" },
  args: {
    activeId: "overview",
    items: [
      { id: "overview", label: "Overview" },
      { id: "inclusions", label: "Inclusions" },
      { id: "exclusions", label: "Exclusions" },
      { id: "add-ons", label: "Add-ons" },
    ],
  },
  render: function Interactive(args) {
    const [activeId, setActiveId] = useState(args.activeId);

    return <SectionNav {...args} activeId={activeId} onSelect={setActiveId} />;
  },
} satisfies Meta<typeof SectionNav>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Sticky: Story = { args: { sticky: true } };
