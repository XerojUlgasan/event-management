import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { PhotoStripField } from "@event-management/ui";
import { samplePhotos } from "./sample-photos";

const meta = {
  title: "Catalog/PhotoStripField",
  component: PhotoStripField,
  parameters: { layout: "padded" },
  args: {
    photos: samplePhotos,
    "aria-label": "Package photos",
    onAdd: () => {},
    onSetCover: () => {},
    onRemove: () => {},
  },
  render: function Interactive(args) {
    const [photos, setPhotos] = useState(args.photos);
    const [coverId, setCoverId] = useState(args.coverId);

    return (
      <div style={{ maxWidth: 660 }}>
        <PhotoStripField
          {...args}
          photos={photos}
          coverId={coverId}
          onSetCover={setCoverId}
          onRemove={(id) =>
            setPhotos((list) => list.filter((photo) => photo.id !== id))
          }
          onReorder={(ids) =>
            setPhotos((list) =>
              ids.flatMap((id) => list.filter((photo) => photo.id === id)),
            )
          }
        />
      </div>
    );
  },
} satisfies Meta<typeof PhotoStripField>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Uploading: Story = { args: { uploading: true } };

export const Empty: Story = { args: { photos: [] } };

export const Disabled: Story = { args: { disabled: true } };
