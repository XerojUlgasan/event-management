import { databaseUrl } from "./config.js";
import { createOrganizerDatabase } from "./organizer-database.js";

export const db = createOrganizerDatabase({ connectionString: databaseUrl });
