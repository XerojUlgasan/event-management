import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "@event-management/ui";
import type { VenuePin } from "@event-management/contracts/organizer-catalog";
import type { LngLat, Map as MapLibreMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "../../styles/catalog/venue-map.css";

type Props = {
  pin: VenuePin | null;
  showRecenter?: boolean;
  onChange?: (pin: VenuePin) => void;
  onReadyChange?: (ready: boolean) => void;
};

function coordinates(point: LngLat): VenuePin {
  const { lat, lng } = point.wrap();

  return { latitude: lat, longitude: lng };
}

/** An empty picker starts over the Philippines without selecting the center. */
export function VenueMap({
  pin,
  showRecenter = false,
  onChange,
  onReadyChange,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const activeMap = useRef<MapLibreMap | null>(null);
  const sync = useRef<(value: VenuePin | null) => void>(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [awayFromPin, setAwayFromPin] = useState(false);
  const editable = !!onChange;

  useEffect(() => onReadyChange?.(state === "ready"), [onReadyChange, state]);

  const currentPin = useEffectEvent(() => pin);

  const select = useEffectEvent((point: LngLat) =>
    onChange?.(coordinates(point)),
  );

  useEffect(() => {
    let disposed = false;
    let map: MapLibreMap | undefined;
    let marker: Marker | undefined;

    const timer = setTimeout(() => setState("failed"), 15000);

    setState("loading");
    setAwayFromPin(false);

    async function load() {
      const { default: lib } = await import("maplibre-gl");

      if (disposed || !container.current) return;

      const initial = currentPin();
      const instance = new lib.Map({
        container: container.current,
        style: "https://tiles.openfreemap.org/styles/liberty",
        ...(initial
          ? {
              center: [initial.longitude, initial.latitude] as [number, number],
              zoom: 16,
            }
          : {
              bounds: new lib.LngLatBounds([116, 4.5], [127, 21.5]),
              fitBoundsOptions: { padding: 12 },
            }),
        scrollZoom: true,
        dragRotate: false,
      });
      activeMap.current = map = instance;

      if (showRecenter && !editable) {
        instance.on("moveend", () => {
          const saved = currentPin();
          const center = instance.getCenter();
          const destination =
            saved && new lib.LngLat(saved.longitude, saved.latitude);

          setAwayFromPin(!!destination && center.distanceTo(destination) > 1);
        });
      }

      instance.addControl(
        new lib.NavigationControl({ showCompass: false }),
        "top-right",
      );
      instance.once("load", () => {
        clearTimeout(timer);

        if (!disposed) setState("ready");
      });
      instance.on("error", () => {
        // A missing tile can recover. A failed style cannot display the map.
        if (!disposed && !instance.getStyle()) setState("failed");
      });

      const point = new lib.Marker({
        draggable: editable,
        scale: editable ? 1.25 : 1.1,
        color:
          getComputedStyle(container.current)
            .getPropertyValue("--accent")
            .trim() || undefined,
      });
      marker = point;
      sync.current = (value) => {
        if (!value) {
          point.remove();

          return;
        }

        const position = point.getLngLat();

        if (
          position &&
          position.lat === value.latitude &&
          position.lng === value.longitude
        )
          return;

        const center = new lib.LngLat(value.longitude, value.latitude);
        point.setLngLat(center).addTo(instance);
        instance.jumpTo({ center, zoom: 16 });
      };

      if (initial) sync.current(initial);

      if (!editable) return;

      point.on("dragend", () => select(point.getLngLat()));
      instance.on("click", ({ lngLat }) => {
        point.setLngLat(lngLat).addTo(instance);
        select(lngLat);
      });
    }

    void load().catch(() => {
      if (!disposed) setState("failed");
    });

    return () => {
      disposed = true;
      clearTimeout(timer);
      marker?.remove();
      map?.remove();
      activeMap.current = null;
      sync.current = null;
    };
  }, [attempt, editable, showRecenter]);

  useEffect(() => sync.current?.(pin), [pin]);

  return (
    <div className="venue-map-wrap">
      <div
        ref={container}
        className="venue-map"
        role="group"
        aria-label={editable ? "Venue location map" : "Map of venue location"}
      />
      {showRecenter && !editable && pin && state === "ready" && awayFromPin && (
        <Button
          className="venue-map-recenter"
          size="small"
          variant="secondary"
          icon="location"
          onClick={() => {
            const map = activeMap.current;

            if (!map) return;

            map.setCenter([pin.longitude, pin.latitude]);
            map.getCanvas().focus({ preventScroll: true });
          }}
        >
          Recenter map
        </Button>
      )}
      {state === "failed" ? (
        <p role="status">
          Map could not be loaded.{" "}
          <Button
            size="small"
            variant="link"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Retry map
          </Button>
        </p>
      ) : (
        editable && (
          <Button
            size="small"
            variant="link"
            disabled={state !== "ready"}
            onClick={() => {
              const center = activeMap.current?.getCenter();

              if (center) onChange?.(coordinates(center));
            }}
          >
            Place pin at map center
          </Button>
        )
      )}
    </div>
  );
}
