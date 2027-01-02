import { config } from "../env.js";

export const venueSlotRulesEnabled = () =>
  config.VENUE_SLOT_RULES_ENABLED !== "false";
