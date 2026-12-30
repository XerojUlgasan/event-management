import { useEffect, useState, type RefObject } from "react";
import { Button, Icon, useNotifications } from "@event-management/ui";
import type { NotificationPage } from "@event-management/contracts/notifications";
import {
  createMyConversation,
  getMyStorefrontConversation,
} from "../../../../lib/data/messages/conversations";
import { markNotificationRead } from "../../../../lib/data/notifications/notifications";
import {
  customerConversationPath,
  navigateWorkspace,
  storefrontCustomerPath,
} from "../../../../lib/navigation/workspace-navigation";
import { useRequestGeneration } from "../../../../lib/pagination/use-request-generation";
import {
  loadCustomerHomeStep,
  type CustomerHomeStep,
} from "../../../../lib/services/customer-home/next-step";
import { firstName } from "../../../../lib/utils/formatting/name";
import type { NotificationControls } from "../../../notifications/NotificationBell";
import { HomeEvent } from "./HomeEvent";
import { HomeUpdates } from "./HomeUpdates";
import { Sprig } from "./HomeArtwork";

const categories = [
  ["packages", "Packages", "wedding"],
  ["services", "Services", "garden-bouquet"],
  ["venues", "Venues", "garden-wedding-dinner"],
  ["organizers", "Organizers", "acoustic-wedding-duo"],
] as const;

export function CustomerHomeNextStep({
  userName,
  storefrontSlug,
  notifications,
  bell,
}: {
  userName: string;
  storefrontSlug?: string;
  notifications?: NotificationPage | null;
  bell: RefObject<NotificationControls | null>;
}) {
  const { notifyError } = useNotifications();
  const generation = useRequestGeneration();
  const [step, setStep] = useState<CustomerHomeStep | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [opening, setOpening] = useState<string>();
  const [actionError, setActionError] = useState("");

  const navigate = (path: string) =>
    navigateWorkspace(storefrontCustomerPath(path, storefrontSlug));

  const retry = () => {
    setFailed(false);
    setStep(null);
    setAttempt((value) => value + 1);
  };

  useEffect(() => {
    if (notifications === undefined || opening) return;

    let current = true;
    loadCustomerHomeStep(notifications)
      .then((next) => {
        if (current) {
          setStep(next);
          setFailed(false);
        }
      })
      .catch((cause) => {
        if (!current) return;

        setFailed(true);
        notifyError(cause, "Unable to load your event.");
      });

    return () => {
      current = false;
    };
  }, [attempt, notifyError, notifications, opening]);

  // A bell refresh must not interrupt starting a conversation or opening an offer.
  useEffect(
    () => () => {
      generation.bump();
    },
    [generation],
  );

  useEffect(() => {
    if (!step?.expiresAt || failed) return;

    const timeout = window.setTimeout(
      () => setAttempt((n) => n + 1),
      Math.min(
        Math.max(Date.parse(step.expiresAt) - Date.now() + 1, 1),
        2_147_483_647,
      ),
    );

    return () => window.clearTimeout(timeout);
  }, [step, failed]);

  async function open(action: CustomerHomeStep["action"]) {
    if (opening) return;

    if (action.kind === "navigate") return navigate(action.path);

    const ticket = generation.bump();
    setOpening(action.label);
    setActionError("");

    try {
      if (action.kind === "start") {
        const { conversation } = storefrontSlug
          ? await getMyStorefrontConversation(storefrontSlug)
          : await createMyConversation();

        if (generation.isCurrent(ticket))
          navigate(customerConversationPath(conversation.id));

        return;
      }

      const updated = await loadCustomerHomeStep();

      if (!generation.isCurrent(ticket)) return;

      if (
        updated.action.kind !== "quotation" ||
        updated.action.path !== action.path
      ) {
        setStep(updated);
        setActionError("Your next step has changed. Check the latest details.");

        return;
      }

      if (updated.action.notificationId) {
        await markNotificationRead(updated.action.notificationId);
        bell.current?.refresh();
      }

      if (generation.isCurrent(ticket)) navigate(updated.action.path);
    } catch (cause) {
      if (generation.isCurrent(ticket))
        setActionError(notifyError(cause, "Unable to open your next step."));
    } finally {
      if (generation.isCurrent(ticket)) setOpening(undefined);
    }
  }

  const fresh = step?.mode === "new";
  const name = userName.includes("@") ? "" : firstName(userName);

  return (
    <div className="customer-home">
      <div className="home-welcome">
        <h1>
          {fresh ? "Welcome" : "Welcome back"}
          {name && `, ${name}`}
          <Sprig />
        </h1>
        {step?.booking && !failed && (
          <Button
            aria-label="Plan another event"
            className="home-plan"
            variant="secondary"
            icon="plus"
            onClick={() => navigate("/app/catalogs")}
          >
            Plan another event
          </Button>
        )}
      </div>
      {step && !failed ? (
        <HomeEvent
          step={step}
          open={open}
          opening={opening}
          error={actionError}
        />
      ) : (
        <section className="home-fallback">
          <Icon name={failed ? "alert" : "spinner"} size={28} />
          <h2 role={failed ? "alert" : "status"}>
            {failed ? "We couldn’t load your event." : "Checking for updates…"}
          </h2>
          {failed && (
            <Button icon="refresh" onClick={retry}>
              Try again
            </Button>
          )}
        </section>
      )}
      <div className="home-lower">
        <HomeUpdates
          notifications={notifications}
          bell={bell}
          navigate={navigate}
        />
        <section className="home-explore">
          <div className="home-section-title">
            <h2>{fresh ? "Browse by category" : "Explore catalogs"}</h2>
          </div>
          <div className="home-tiles">
            {categories.map(([slug, title, photo]) => (
              <Button
                variant="plain"
                className="home-tile"
                key={slug}
                onClick={() => navigate(`/app/catalogs?catalog=${slug}`)}
              >
                <img src={`/images/${photo}.jpg`} alt="" />
                <span>
                  {title}
                  <Icon name="arrowUpRight" size={20} />
                </span>
              </Button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
