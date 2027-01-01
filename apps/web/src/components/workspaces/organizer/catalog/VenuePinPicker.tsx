import { useEffect, useState } from "react";
import { Button, Icon } from "@event-management/ui";
import type { VenuePin } from "@event-management/contracts/organizer-catalog";
import { lookupVenueAddress } from "../../../../lib/data/catalog/organizer-catalog";
import { VenueMap } from "../../../catalog/VenueMap";

/** Unmounting on address change, cancel or discard also retires the lookup. */
export function VenuePinPicker({
  organizerSlug,
  address,
  initialPin,
  onConfirm,
}: {
  organizerSlug: string;
  address: string;
  initialPin: VenuePin | null;
  onConfirm: (pin: VenuePin) => void;
}) {
  const [pin, setPin] = useState(initialPin);
  const [mapReady, setMapReady] = useState(false);
  const [status, setStatus] = useState<
    "searching" | "estimated" | "manual" | "missing" | "unavailable"
  >(initialPin ? "manual" : "searching");

  useEffect(() => {
    if (status !== "searching") return;

    let active = true;

    const timeout = setTimeout(() => {
      active = false;
      setStatus("unavailable");
    }, 8000);

    lookupVenueAddress(organizerSlug, address).then(
      ({ pin }) => {
        if (!active) return;

        setPin(pin);
        setStatus(pin ? "estimated" : "missing");
      },
      () => {
        if (active) setStatus("unavailable");
      },
    );

    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [address, organizerSlug, status]);

  const failed = status === "missing" || status === "unavailable";

  return (
    <div className="full venue-picker">
      <div
        className={failed ? "venue-picker-row" : "venue-pin-label"}
        role="status"
      >
        {!failed && <Icon name="location" size={16} />}
        {status === "searching" && "Finding the address…"}
        {status === "estimated" && "Estimated pin"}
        {status === "manual" && "Selected pin"}
        {failed && (
          <>
            <span>
              {status === "missing"
                ? "No match found."
                : "Address lookup is unavailable."}{" "}
              Place the pin manually on the Philippines map.
            </span>
            <Button variant="link" onClick={() => setStatus("searching")}>
              Try again
            </Button>
          </>
        )}
      </div>
      <VenueMap
        pin={pin}
        onReadyChange={setMapReady}
        onChange={(point) => {
          setPin(point);
          setStatus("manual");
        }}
      />
      <div className="venue-picker-row">
        <div>
          <strong>Is the pin in the right spot?</strong>
          <p>Drag the pin or tap the map to mark the entrance.</p>
        </div>
        <Button
          disabled={!pin || !mapReady}
          icon="check"
          onClick={() => pin && onConfirm(pin)}
        >
          Confirm location
        </Button>
      </div>
      {!initialPin && (
        <a href="https://www.geoapify.com/" target="_blank" rel="noreferrer">
          Powered by Geoapify
        </a>
      )}
    </div>
  );
}
