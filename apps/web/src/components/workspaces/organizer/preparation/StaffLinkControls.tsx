import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  StaffLinkAction,
  StaffLinkResult,
} from "@event-management/contracts/event-preparation";
import {
  Button,
  Dialog,
  FormField,
  InfoDisclosure,
  Input,
  notificationErrorMessage,
} from "@event-management/ui";
import { formatEnPhDate } from "../../../../lib/utils/formatting/dates";
import type { PreparationDay } from "./PreparationLists";
import { useBlockedLineId, useWriteAccess } from "../subscription/write-access";

export function StaffLinkControls({
  day,
  summary,
  busy,
  onShare,
  children,
}: {
  day: PreparationDay;
  summary: string;
  busy: boolean;
  onShare: (dayId: string, action: StaffLinkAction) => Promise<StaffLinkResult>;
  children: ReactNode;
}) {
  const dialogLine = useId();
  const { manageBlocked } = useWriteAccess();
  const lineId = useBlockedLineId();
  const [confirm, setConfirm] = useState<"replace" | "delete" | null>(null);
  const [manualUrl, setManualUrl] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const active = useRef(false);
  const inFlight = useRef(false);
  const copyButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const date = formatEnPhDate(new Date(`${day.day}T00:00:00Z`), "UTC");

  useLayoutEffect(() => {
    active.current = true;

    return () => {
      active.current = false;
    };
  }, []);

  async function manage(action: StaffLinkAction) {
    if (busy || inFlight.current) return;

    inFlight.current = true;
    setPending(true);
    setManualUrl("");
    setStatus("");
    setError("");

    try {
      const { url } = await onShare(day.id, action);

      if (!active.current) return;

      setConfirm(null);

      if (!url) {
        setStatus("Staff link deleted.");
        requestAnimationFrame(() => copyButton.current?.focus());

        return;
      }

      try {
        await navigator.clipboard.writeText(url);

        if (active.current)
          setStatus(
            action === "replace"
              ? "New staff link copied."
              : "Staff link copied.",
          );
      } catch {
        if (active.current) setManualUrl(url);
      }
    } catch (cause) {
      if (active.current)
        setError(
          notificationErrorMessage(
            cause,
            "Unable to manage the staff link. Try again.",
          ),
        );
    } finally {
      inFlight.current = false;

      if (active.current) setPending(false);
    }
  }

  function closeConfirmation() {
    if (inFlight.current) return;

    setConfirm(null);
    setError("");
  }

  const disabled = busy || pending;

  return (
    <>
      <div className="preparation-toolbar">
        <div className="preparation-count" role="status">
          <strong>{summary}</strong>
        </div>
        <div className="preparation-sharing-actions">
          <Button
            ref={copyButton}
            variant="secondary"
            icon="link"
            size="small"
            aria-disabled={disabled || undefined}
            aria-describedby={lineId}
            aria-busy={pending || undefined}
            onClick={() => void manage(day.hasStaffLink ? "copy" : "create")}
          >
            {day.hasStaffLink ? "Copy staff link" : "Create & copy staff link"}
          </Button>
          {day.hasStaffLink && (
            <InfoDisclosure
              label="Manage staff link"
              hint="Manage staff link"
              icon="more"
            >
              <div className="preparation-sharing-menu">
                <Button
                  variant="secondary"
                  size="small"
                  disabled={disabled}
                  aria-describedby={lineId}
                  onClick={() => {
                    setError("");
                    setConfirm("replace");
                  }}
                >
                  Replace link
                </Button>
                <Button
                  variant="danger"
                  size="small"
                  disabled={disabled}
                  aria-describedby={lineId}
                  onClick={() => {
                    setError("");
                    setConfirm("delete");
                  }}
                >
                  Delete link
                </Button>
              </div>
            </InfoDisclosure>
          )}
          {children}
        </div>
      </div>
      <p className="preparation-sharing-hint">
        Anyone with the link can check and uncheck activities for {date} only.
      </p>
      <div className="preparation-sharing-status" role="status">
        {status}
      </div>
      {!confirm && error && (
        <div className="preparation-feedback">
          <p role="alert">{error}</p>
        </div>
      )}
      {manualUrl && (
        <div className="preparation-sharing-fallback">
          <FormField
            label="Staff link"
            description="Clipboard unavailable. Select and copy this link."
          >
            {(props) => (
              <Input
                {...props}
                value={manualUrl}
                readOnly
                onFocus={(event) => event.currentTarget.select()}
              />
            )}
          </FormField>
        </div>
      )}
      {confirm && (
        <Dialog
          className="preparation-dialog"
          title={
            confirm === "replace" ? "Replace staff link?" : "Delete staff link?"
          }
          intro="The current link will stop working immediately. Progress stays saved."
          initialFocus={cancelButton}
          onClose={closeConfirmation}
          actions={
            <>
              <Button
                ref={cancelButton}
                variant="secondary"
                disabled={pending}
                onClick={closeConfirmation}
              >
                Cancel
              </Button>
              {manageBlocked && <p id={dialogLine}>{manageBlocked}</p>}
              <Button
                variant="danger"
                pending={pending}
                disabled={!!manageBlocked}
                aria-describedby={manageBlocked ? dialogLine : undefined}
                onClick={() => void manage(confirm)}
              >
                {confirm === "replace" ? "Replace & copy" : "Delete link"}
              </Button>
            </>
          }
        >
          {error && (
            <div className="preparation-feedback">
              <p role="alert">{error}</p>
            </div>
          )}
        </Dialog>
      )}
    </>
  );
}
