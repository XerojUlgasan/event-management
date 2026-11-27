import type { OrganizerPlan } from "../../utils/platform/platform";

const storagePrefix = "gather:demo-onboarding:";
export const demoOnboardingChange = "gather:demo-onboarding-change";

const verificationStatuses = {
  subscribed: "Not submitted",
  pending: "Pending",
  review: "In review",
  approved: "Approved",
  declined: "Declined",
} as const;

export type VerificationStatus = keyof typeof verificationStatuses;

export { verificationStatuses };

export type DemoApplication = {
  id: string;
  plan: OrganizerPlan;
  status: VerificationStatus;
};

const nextStatuses: Record<VerificationStatus, VerificationStatus[]> = {
  subscribed: ["pending"],
  pending: ["review"],
  review: ["approved", "declined"],
  approved: [],
  declined: ["pending"],
};

function readApplication(id: string): DemoApplication | null {
  const raw = localStorage.getItem(storagePrefix + id);

  if (!raw) return null;

  try {
    const record: unknown = JSON.parse(raw);

    if (!record || typeof record !== "object") return null;

    const plan = "plan" in record ? record.plan : null;
    const status = "status" in record ? record.status : null;

    if (
      (plan === "studio" || plan === "team") &&
      typeof status === "string" &&
      Object.hasOwn(verificationStatuses, status)
    )
      return { id, plan, status: status as VerificationStatus };
  } catch {
    // A malformed demo record can be recreated in this browser.
  }

  return null;
}

export function getDemoApplication(id: string) {
  return readApplication(id);
}

export function listDemoApplications() {
  const applications: DemoApplication[] = [];

  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);

    if (!key?.startsWith(storagePrefix)) continue;

    const application = readApplication(key.slice(storagePrefix.length));

    if (application) applications.push(application);
  }

  return applications;
}

export function advanceDemoApplication(
  id: string,
  plan: OrganizerPlan,
  to: VerificationStatus,
  sample?: DemoApplication,
) {
  const current = readApplication(id) ?? sample;
  const allowed = current ? nextStatuses[current.status] : ["subscribed"];

  if (!allowed.includes(to)) return false;

  localStorage.setItem(
    storagePrefix + id,
    JSON.stringify({ plan: current?.plan ?? plan, status: to }),
  );
  window.dispatchEvent(new Event(demoOnboardingChange));

  return true;
}
