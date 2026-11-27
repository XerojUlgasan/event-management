BEGIN;

-- Plain PostgreSQL keeps the earlier no-op publisher for HTTP polling. The
-- tenant runtime still needs to resolve and call that helper after saving.
GRANT USAGE ON SCHEMA clemora_conversation_events TO gather_tenant_runtime;
GRANT EXECUTE ON FUNCTION clemora_conversation_events.broadcast_message_added(uuid, jsonb)
  TO gather_tenant_runtime;

COMMIT;
