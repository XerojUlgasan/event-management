import { defaultAgentSettings } from "@event-management/contracts/ai-agent-settings";
import type { Kysely } from "kysely";
import {
  getAgentSettingsData,
  getOrganizerAgentSettingsData,
} from "../../data/ai-agent-settings/get-agent-settings.js";
import type { DB } from "../../db/types.js";
import { settingsResponse } from "./settings-response.js";

export async function getAgentSettingsService(db: Kysely<DB>) {
  return settingsResponse(await getAgentSettingsData(db));
}

export async function getOrganizerAssistantSettings(
  db: Kysely<DB>,
  organizerId: string,
) {
  const row = await getOrganizerAgentSettingsData(db, organizerId);

  return row ? settingsResponse(row).settings : defaultAgentSettings;
}
