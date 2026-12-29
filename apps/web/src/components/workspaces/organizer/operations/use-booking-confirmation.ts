import { useEffect, useRef, useState } from "react";
import { overLimitAdvisories } from "@event-management/contracts/daily-capacity";
import type { ConfirmationState } from "@event-management/contracts/inquiry-confirmation";
import {
  confirmInquiry,
  getInquiryConfirmation,
} from "../../../../lib/data/booking-requests/inquiry-confirmation";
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
  const [loaded, setLoaded] = useState("");
  const [pending, setPending] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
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
          setError("Confirmation belongs to another booking.");
        } else {
          setData(result);
        }

        setLoaded(key);
      },
      (cause: unknown) => {
        if (!active) return;

        setData(undefined);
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

  const advisoryKey = (data?.dailyCapacity ?? [])
    .map((advisory) => advisory.acknowledgement)
    .join("|");

  useEffect(() => {
    setAcknowledged(false);
  }, [advisoryKey]);

  function retry() {
    setError("");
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

    try {
      const quotationId = data.currentQuotation.id;
      const over = overLimitAdvisories(data.dailyCapacity ?? []);
      const result = await confirmInquiry(organizerId, inquiryId, {
        quotationId,
        ...(over.length && acknowledged
          ? {
              acknowledgedDailyCapacity: over.map(
                (advisory) => advisory.acknowledgement,
              ),
            }
          : {}),
      });

      if (result.bookingRequestId !== inquiryId)
        throw new Error(
          "Confirmation response does not match this booking and quotation.",
        );

      if (result.confirmed?.quotation.id !== quotationId) {
        // The server recomputed the daily limit and requires review of the
        // current warning before anything is scheduled.
        if (overLimitAdvisories(result.dailyCapacity ?? []).length) {
          setData(result);

          return;
        }

        throw new Error(
          "Confirmation response does not match this booking and quotation.",
        );
      }

      setData(result);
      onConfirmed();
    } catch (cause) {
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

  return {
    data,
    error,
    loading,
    pending,
    acknowledged,
    setAcknowledged,
    confirm,
    retry,
  };
}
