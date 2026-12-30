import type { Meta, StoryObj } from "@storybook/react-vite";
import { useRef, useState } from "react";
import {
  type WorkspaceDialogHandle,
  Button,
  Input,
  WorkspaceDialog,
} from "@event-management/ui";

const meta = {
  title: "Organisms/WorkspaceDialog",
  component: WorkspaceDialog,
  args: {
    title: "Booking request",
    icon: "clipboard",
    context: "Birthday",
    sidebarLabel: "Preview",
    sidebarIcon: "eye",
    returnLabel: "Request",
    children: (
      <label>
        Contact name
        <Input />
      </label>
    ),
    sidebar: <p>Package details</p>,
    onClose: () => {},
  },
  render: function Example(args) {
    const workspace = useRef<WorkspaceDialogHandle>(null);
    const [open, setOpen] = useState(false);

    return (
      <>
        <Button onClick={() => setOpen(true)}>Open workspace</Button>
        {open && (
          <WorkspaceDialog
            {...args}
            ref={workspace}
            sidebar={
              args.sidebar && (
                <>
                  {args.sidebar}
                  <Button onClick={() => workspace.current?.showMain()}>
                    Return to {args.returnLabel}
                  </Button>
                </>
              )
            }
            onClose={() => setOpen(false)}
          />
        )}
      </>
    );
  },
} satisfies Meta<typeof WorkspaceDialog>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Preview: Story = {};

export const Chat: Story = {
  args: {
    title: "Event details",
    icon: "calendar",
    sidebarLabel: "Chat",
    sidebarIcon: "message",
    returnLabel: "Details",
    sidebar: (
      <label>
        Reply
        <Input />
      </label>
    ),
  },
};

export const WithoutSidebar: Story = { args: { sidebar: null } };
