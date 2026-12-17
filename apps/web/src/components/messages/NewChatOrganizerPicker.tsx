import { Button, ListingCard, useNotifications } from "@event-management/ui";
import { useEffect, useState } from "react";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import {
  getPublicOrganizerDirectory,
  type DirectoryOrganizer,
} from "../../lib/data/catalog/public-discovery";

export function NewChatOrganizerPicker({
  storefrontSlug,
  onSelect,
}: {
  storefrontSlug: string;
  onSelect: (organizer: DirectoryOrganizer | null) => void;
}) {
  const { notifyError } = useNotifications();
  const [organizers, setOrganizers] = useState<DirectoryOrganizer[]>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;

    void getPublicOrganizerDirectory()
      .then((directory) => {
        if (active) setOrganizers(directory);
      })
      .catch((cause) => {
        if (active) setError(notifyError(cause, "Unable to load organizers."));
      });

    return () => {
      active = false;
    };
  }, [attempt, notifyError]);

  const storefront = organizers?.find(({ slug }) => slug === storefrontSlug);

  const choices =
    storefront && organizers
      ? [
          storefront,
          ...organizers
            .filter(({ slug }) => slug !== storefrontSlug)
            .slice(0, 2),
        ]
      : [];

  return (
    <section
      className="messages-organizer-picker"
      aria-label="Choose an organizer"
    >
      {error ? (
        <div>
          <p role="alert">{error}</p>
          <Button
            variant="secondary"
            onClick={() => {
              setError("");
              setAttempt((value) => value + 1);
            }}
          >
            Try again
          </Button>
        </div>
      ) : organizers === undefined ? (
        <p role="status">Loading organizers…</p>
      ) : choices.length === 0 ? (
        <p role="status">This storefront is unavailable.</p>
      ) : null}
      <div className="messages-organizer-options">
        {choices.map((organizer) => (
          <ListingCard
            key={organizer.id}
            title={organizer.name}
            image={organizer.imageUrl && catalogMediaSrc(organizer.imageUrl)}
            icon={organizer.imageUrl ? undefined : "users"}
            metadata={organizer.location}
            selection={{
              label: `Chat with ${organizer.name}`,
              onClick: () => onSelect(organizer),
            }}
          />
        ))}
        <ListingCard
          title="Not decided yet"
          icon="spark"
          metadata="Chat with SALIKHA"
          selection={{
            label: "Not decided yet, chat with SALIKHA",
            onClick: () => onSelect(null),
          }}
        />
      </div>
    </section>
  );
}
