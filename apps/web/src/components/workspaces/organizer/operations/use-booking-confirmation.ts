import { useEffect, useRef, useState } from "react";
import type { ConfirmationState } from "@event-management/contracts/inquiry-confirmation";
import type { VenueConflict } from "@event-management/contracts/venue-conflict";
import {
  confirmInquiry,
  getInquiryConfirmation,
} from "../../../../lib/data/booking-requests/inquiry-confirmation";
import { ApiError } from "../../../../lib/http/request";
import { useWriteAccess } from "../subscription/write-access";

export function useBookingConfirmation({
  organizerId,
  inquiryId,
  enabled,
  refreshVersion,
  onConfirmed,
}: {
  organizerId: string;
  inquiryId: string;
  enabled: boolean;
  refreshVersion: number | string;
  onConfirmed: () => void;
}) {
  const [data, setData] = useState<ConfirmationState>();
  const [error, setError] = useState("");
  const [venueConflict, setVenueConflict] = useState<VenueConflict>();
  const [loaded, setLoaded] = useState("");
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const submitting = useRef(false);
  const key = JSON.stringify([organizerId, inquiryId, refreshVersion, attempt]);
  const loading = enabled && loaded !== key;

  useEffect(() => {
    if (!enabled || !loading || pending) return;

    let active = true;
    getInquiryConfirmation(organizerId, inquiryId).then(
      (result) => {
        if (!active) return;

        if (result.bookingRequestId !== inquiryId) {
          setData(undefined);
          setVenueConflict(undefined);
          setError("Confirmation belongs to another booking.");
        } else {
          setData(result);
        }

        setLoaded(key);
      },
      (cause: unknown) => {
        if (!active) return;

        setData(undefined);
        setVenueConflict(undefined);
        setError(
          cause instanceof Error
            ? cause.message
            : "Unable to load confirmation.",
        );
        setLoaded(key);
      },
    );

    return () => {
      active = false;
    };
  }, [organizerId, inquiryId, enabled, key, loading, pending]);

  useEffect(() => {
    setError("");
    setVenueConflict(undefined);
  }, [organizerId, inquiryId, refreshVersion]);

  function retry() {
    setError("");
    setVenueConflict(undefined);
    setAttempt((value) => value + 1);
  }

  const { manageBlocked } = useWriteAccess();

  async function confirm() {
    if (
      manageBlocked ||
      !data?.currentQuotation ||
      !data.canConfirm ||
      loading ||
      submitting.current
    )
      return;

    submitting.current = true;
    setPending(true);
    setError("");
    setVenueConflict(undefined);

    try {
      const quotationId = data.currentQuotation.id;
      const result = await confirmInquiry(organizerId, inquiryId, {
        quotationId,
      });

      if (
        result.bookingRequestId !== inquiryId ||
        result.confirmed?.quotation.id !== quotationId
      )
        throw new Error(
          "Confirmation response does not match this booking and quotation.",
        );

      setData(result);
      setError("");
      setVenueConflict(undefined);
      onConfirmed();
    } catch (cause) {
      setVenueConflict(
        cause instanceof ApiError ? cause.venueConflict : undefined,
      );
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to confirm this booking.",
      );
      setAttempt((value) => value + 1);
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return { data, error, venueConflict, loading, pending, confirm, retry };
}
