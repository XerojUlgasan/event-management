import { useEffect, useRef, useState } from "react";
import { Badge, Button, Icon, type BadgeTone } from "@event-management/ui";
import { sampleReviewCases } from "../../demo/platform/review-queue";
import {
  advanceDemoApplication,
  demoOnboardingChange,
  listDemoApplications,
  verificationStatuses,
  type DemoApplication,
  type VerificationStatus,
} from "../../lib/services/platform/demo-onboarding";
import { organizerPlans } from "../../lib/utils/platform/platform";

type ReviewRow = DemoApplication & { name: string; sample: boolean };

const tones: Record<VerificationStatus, BadgeTone> = {
  subscribed: "neutral",
  pending: "warning",
  review: "info",
  approved: "success",
  declined: "danger",
};

export function SuperAdminPage() {
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const statusById = useRef(new Map<string, HTMLDivElement>());
  const focusRow = useRef("");

  useEffect(() => {
    if (!focusRow.current) return;

    statusById.current.get(focusRow.current)?.focus();
    focusRow.current = "";
  }, [rows]);

  useEffect(() => {
    function refresh() {
      try {
        const stored = listDemoApplications();

        const samples = sampleReviewCases.map((sample) => ({
          ...sample,
          ...stored.find((item) => item.id === sample.id),
          sample: true,
        }));

        const applications = stored
          .filter(
            (item) =>
              item.status !== "subscribed" &&
              !sampleReviewCases.some((sample) => sample.id === item.id),
          )
          .map((item, index) => ({
            ...item,
            name: `Browser application ${index + 1}`,
            sample: false,
          }));

        setRows([...samples, ...applications]);
        setError("");
      } catch {
        setError(
          "Browser storage is unavailable. Demo applications and changes cannot be loaded.",
        );
      } finally {
        setReady(true);
      }
    }

    refresh();
    window.addEventListener("storage", refresh);
    window.addEventListener(demoOnboardingChange, refresh);

    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(demoOnboardingChange, refresh);
    };
  }, []);

  function advance(row: ReviewRow, status: VerificationStatus) {
    try {
      if (
        !advanceDemoApplication(
          row.id,
          row.plan,
          status,
          row.sample ? row : undefined,
        )
      ) {
        setError(
          "This application has changed. Refresh the page to see its current status.",
        );

        return;
      }

      focusRow.current = row.id;
      setError("");
      setMessage(
        `${row.name} is now ${verificationStatuses[status].toLowerCase()}. Saved in this browser only.`,
      );
    } catch {
      setError(
        "Could not save this demo change. Check that browser storage is available and try again.",
      );
    }
  }

  const pending = rows.filter((row) => row.status === "pending").length;

  const inReview = rows.filter((row) => row.status === "review").length;

  const completed = rows.filter(
    (row) => row.status === "approved" || row.status === "declined",
  ).length;

  return (
    <div className="gather-wrap review-console">
      <div className="review-console-heading">
        <div>
          <h1>Organizer reviews</h1>
        </div>
        <a className="review-console-back" href="/main?view=organizer">
          Open organizer demo <Icon name="arrow" size={16} />
        </a>
      </div>

      <div className="review-console-notice">
        <Icon name="info" size={20} />
        <p>
          <strong>Demo only.</strong> Review decisions are saved in this
          browser.
        </p>
      </div>

      <section
        className="review-console-stats"
        aria-label="Application summary"
      >
        <div>
          <span>Awaiting review</span>
          <strong>{ready ? pending : "—"}</strong>
          <small>Ready to begin</small>
        </div>
        <div>
          <span>In review</span>
          <strong>{ready ? inReview : "—"}</strong>
          <small>Awaiting a decision</small>
        </div>
        <div>
          <span>Decided</span>
          <strong>{ready ? completed : "—"}</strong>
          <small>Approved or declined</small>
        </div>
      </section>

      <section
        className="review-console-queue"
        aria-labelledby="review-queue-title"
      >
        <div className="review-console-queue-head">
          <div>
            <p className="review-console-eyebrow">The review queue</p>
            <h2 id="review-queue-title">Applications</h2>
            <p>Sample cases and applications started in this browser.</p>
          </div>
          <Badge tone="neutral">
            {ready ? `${rows.length} total` : "Loading"}
          </Badge>
        </div>
        {error && (
          <p className="review-console-error" role="alert">
            {error}
          </p>
        )}
        <p className="review-console-live" role="status">
          {message}
        </p>
        {!ready ? (
          <p className="review-console-empty">Loading demo applications…</p>
        ) : rows.length === 0 ? (
          <p className="review-console-empty">
            No demo applications available.
          </p>
        ) : (
          <ul className="review-console-list">
            {rows.map((row) => (
              <li className="review-console-row" key={row.id}>
                <div className="review-console-identity">
                  <span className="review-console-avatar">
                    <Icon name={row.sample ? "spark" : "clipboard"} size={19} />
                  </span>
                  <div>
                    <h3>{row.name}</h3>
                    <p>
                      {row.sample ? "Sample case" : "This browser"}{" "}
                      <span aria-hidden="true">·</span>{" "}
                      {organizerPlans[row.plan]} plan
                    </p>
                  </div>
                </div>
                <div
                  className="review-console-status"
                  tabIndex={-1}
                  ref={(element) => {
                    if (element) statusById.current.set(row.id, element);
                    else statusById.current.delete(row.id);
                  }}
                >
                  <span className="review-console-mobile-label">Status</span>
                  <Badge tone={tones[row.status]}>
                    {verificationStatuses[row.status]}
                  </Badge>
                </div>
                <div className="review-console-actions">
                  {row.status === "pending" && (
                    <Button
                      size="small"
                      variant="secondary"
                      onClick={() => advance(row, "review")}
                    >
                      Start review
                    </Button>
                  )}
                  {row.status === "review" && (
                    <>
                      <Button
                        size="small"
                        variant="secondary"
                        onClick={() => advance(row, "declined")}
                      >
                        Decline
                      </Button>
                      <Button
                        size="small"
                        onClick={() => advance(row, "approved")}
                      >
                        Approve
                      </Button>
                    </>
                  )}
                  {row.status === "approved" && <span>Review complete</span>}
                  {row.status === "declined" && (
                    <span>Awaiting resubmission</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="review-console-footnote">
        Want to try the full flow?{" "}
        <a href="/main?view=organizer">Start an organizer application</a> in
        this browser, then return here.
      </p>
    </div>
  );
}
