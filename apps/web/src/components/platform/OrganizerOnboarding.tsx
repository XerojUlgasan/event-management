import { useEffect, useRef, useState } from "react";
import { Badge, Button, Icon, type BadgeTone } from "@event-management/ui";
import {
  advanceDemoApplication,
  demoOnboardingChange,
  getDemoApplication,
  verificationStatuses,
  type DemoApplication,
  type VerificationStatus,
} from "../../lib/services/platform/demo-onboarding";
import {
  organizerPlans,
  type OrganizerPlan,
} from "../../lib/utils/platform/platform";

const details: Record<
  VerificationStatus,
  { description: string; tone: BadgeTone }
> = {
  subscribed: {
    description:
      "Submit a sample business verification to enter the demo review queue.",
    tone: "neutral",
  },
  pending: {
    description: "Your sample application is in the review queue.",
    tone: "warning",
  },
  review: {
    description: "Your sample application is being reviewed.",
    tone: "info",
  },
  approved: {
    description:
      "Your sample application passed review. Explore an example storefront to see what customers can visit.",
    tone: "success",
  },
  declined: {
    description:
      "Your sample application was declined. You can submit it again for another review.",
    tone: "danger",
  },
};

export function OrganizerOnboarding({
  profileId,
  selectedPlan,
}: {
  profileId: string;
  selectedPlan: OrganizerPlan;
}) {
  const [application, setApplication] = useState<
    DemoApplication | null | undefined
  >();
  const [feedback, setFeedback] = useState("");
  const [storageError, setStorageError] = useState(false);
  const verificationStatus = useRef<HTMLDivElement>(null);
  const focusVerification = useRef(false);

  useEffect(() => {
    const refresh = () => {
      try {
        setApplication(getDemoApplication(profileId));
        setStorageError(false);
      } catch {
        setStorageError(true);
      }
    };

    refresh();
    window.addEventListener(demoOnboardingChange, refresh);
    window.addEventListener("storage", refresh);

    return () => {
      window.removeEventListener(demoOnboardingChange, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [profileId]);

  useEffect(() => {
    if (!focusVerification.current) return;

    verificationStatus.current?.focus();
    focusVerification.current = false;
  }, [application?.status]);

  if (storageError)
    return (
      <p className="gather-surface" role="alert">
        Allow browser storage to use the onboarding demo.
      </p>
    );

  if (application === undefined)
    return (
      <p className="gather-surface" role="status">
        Loading onboarding…
      </p>
    );

  const plan = application?.plan ?? selectedPlan;
  const status = application?.status;
  const verification = status ? details[status] : null;

  function advance(to: VerificationStatus) {
    try {
      const updated = advanceDemoApplication(profileId, plan, to);

      focusVerification.current = updated;
      setApplication(getDemoApplication(profileId));
      setFeedback(
        updated ? "" : "This application changed. Review its latest status.",
      );
    } catch {
      setFeedback("We couldn’t save your update in this browser. Try again.");
    }
  }

  return (
    <section className="gather-onboarding" aria-labelledby="gather-setup">
      <div className="gather-section-heading">
        <h2 id="gather-setup">Organizer setup</h2>
        <Badge tone="cream">Demo</Badge>
      </div>
      <p className="gather-setup-description">
        Try the subscription and Didit business verification flow with sample
        data. There is no charge and no document upload.
      </p>
      <ol className="gather-steps">
        <li className="gather-surface gather-step">
          <span className="gather-step-icon">
            <Icon name="card" size={22} />
          </span>
          <div className="gather-stack">
            <p className="gather-overline">Step 1</p>
            <h3>Subscription</h3>
            <p>
              <strong>{organizerPlans[plan]}</strong> plan
            </p>
          </div>
          {application ? (
            <Badge tone="success">Demo active</Badge>
          ) : (
            <div className="gather-step-actions">
              <Button onClick={() => advance("subscribed")}>
                Activate demo plan
              </Button>
              <a className="gather-text-link" href="/pricing">
                Change plan
              </a>
            </div>
          )}
        </li>
        <li className="gather-surface gather-step">
          <span className="gather-step-icon">
            <Icon name="clipboard" size={22} />
          </span>
          <div className="gather-stack">
            <p className="gather-overline">Step 2</p>
            <h3>Didit business verification</h3>
            <p>
              {verification?.description ?? "Activate a demo plan to continue."}
            </p>
          </div>
          <div className="gather-step-actions">
            <div ref={verificationStatus} role="status" tabIndex={-1}>
              <Badge tone={verification?.tone}>
                {status ? verificationStatuses[status] : "Locked"}
              </Badge>
            </div>
            {status === "subscribed" && (
              <Button onClick={() => advance("pending")}>
                Submit demo verification
              </Button>
            )}
            {status === "declined" && (
              <Button onClick={() => advance("pending")}>
                Resubmit demo verification
              </Button>
            )}
            {status === "approved" && (
              <a className="gather-text-link" href="/event-organizers">
                Explore storefronts <Icon name="arrow" size={16} />
              </a>
            )}
          </div>
        </li>
      </ol>
      {feedback && <p role="alert">{feedback}</p>}
      <a className="gather-text-link gather-review-link" href="/super-admin">
        Open demo review console <Icon name="arrow" size={16} />
      </a>
    </section>
  );
}
