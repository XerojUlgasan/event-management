import type { Meta, StoryObj } from "@storybook/react-vite";
import { PhotoGallery } from "@event-management/ui";
import { samplePhotos } from "./sample-photos";

const meta = {
  title: "Catalog/PhotoGallery",
  component: PhotoGallery,
  parameters: { layout: "padded" },
  args: { photos: samplePhotos },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 640 }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof PhotoGallery>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const SinglePhoto: Story = {
  args: { photos: samplePhotos.slice(0, 1) },
};

export const Empty: Story = { args: { photos: [] } };

export const CoverOnly: Story = { args: { coverOnly: true } };
