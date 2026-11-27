import {
  businessInformationResponseSchema,
  type BusinessInformationResponse,
} from "@event-management/contracts/business-information";
import { ORGANIZER_SLUG_HEADER } from "../../services/organizers/branding";
import { getServerApiUrl } from "../http/api-url";

export async function loadBusinessInformation(
  organizer?: string,
): Promise<BusinessInformationResponse> {
  const response = await fetch(`${getServerApiUrl()}/business-information`, {
    cache: "no-store",
    headers: organizer ? { [ORGANIZER_SLUG_HEADER]: organizer } : undefined,
    signal: AbortSignal.timeout(3000),
  });

  if (!response.ok)
    throw new Error(`Business information request failed (${response.status})`);

  const json: unknown = await response.json();

  return businessInformationResponseSchema.parse(json);
}
