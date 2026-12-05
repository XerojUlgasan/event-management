import type { Pool } from "pg";

// Match the Node API pool when integration tests create a fresh database.
export const testOrganizerId = "00000000-0000-4000-8000-000000000001";

export const testOrganizerOptions = `-c clemora.organizer_id=${testOrganizerId}`;

export async function provisionTestOrganizer(pool: Pool) {
  await pool.query(
    "INSERT INTO organizers (id, slug, name, published_at) VALUES ($1, 'test-organizer', 'Test Organizer', now())",
    [testOrganizerId],
  );
}
