import { Button, FormField, Input, Panel, Toast } from "@event-management/ui";
import { useState, type SubmitEvent } from "react";
import { saveOrganizerBusinessName } from "../../../../lib/data/salikha/onboarding";
import { organizerWorkspaceHref } from "../../../../lib/navigation/salikha-routes";

export function OrganizerSetup({ organizerId }: { organizerId: string }) {
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const businessName = name.trim();

    if (!businessName) {
      setError("Enter your business name.");

      return;
    }

    setSaving(true);
    setError("");

    try {
      const { organizer } = await saveOrganizerBusinessName(
        organizerId,
        businessName,
      );
      window.location.replace(organizerWorkspaceHref(organizer.id));
    } catch {
      setError("We couldn’t save your business name. Please try again.");
      setSaving(false);
    }
  }

  return (
    <Panel className="organizer-setup-panel">
      <p>
        Starter payment confirmed. Your workspace is private while you set up.
      </p>
      <form className="demo-stack" onSubmit={(event) => void save(event)}>
        <FormField label="Business name">
          {(field) => (
            <Input
              {...field}
              name="businessName"
              autoComplete="organization"
              required
              maxLength={160}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </FormField>
        {error && (
          <Toast tone="danger" placement="inline">
            {error}
          </Toast>
        )}
        <div>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save and open workspace"}
          </Button>
        </div>
      </form>
    </Panel>
  );
}
