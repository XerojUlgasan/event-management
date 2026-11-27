BEGIN;

SET LOCAL lock_timeout = '5s';

-- Claiming, heartbeating and finishing a lease must work after its source is
-- removed. Validate tenant references when the job's source changes.
DROP POLICY gather_job_source ON public.background_jobs;

CREATE FUNCTION gather_organizer_access.check_job_source()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  source_available boolean;
BEGIN
  IF current_user <> 'gather_tenant_runtime' OR NEW.organizer_id IS NULL THEN
    RETURN NEW;
  END IF;

  source_available := CASE NEW.type
    WHEN 'embed_package' THEN EXISTS (
      SELECT FROM public.packages AS source WHERE source.id = (NEW.payload->>'packageId')::uuid
    )
    WHEN 'embed_service' THEN EXISTS (
      SELECT FROM public.services AS source WHERE source.id = (NEW.payload->>'serviceId')::uuid
    )
    WHEN 'extract_supporting_document' THEN EXISTS (
      SELECT FROM public.supporting_documents AS source WHERE source.id = (NEW.payload->>'documentId')::uuid
    )
    WHEN 'embed_document_chunk' THEN EXISTS (
      SELECT FROM public.supporting_document_chunks AS source WHERE source.id = (NEW.payload->>'chunkId')::uuid
    )
    WHEN 'process_image_message' THEN EXISTS (
      SELECT FROM public.messages AS source
      WHERE source.id = (NEW.payload->>'messageId')::uuid
        AND source.conversation_id = (NEW.payload->>'conversationId')::uuid
    )
    ELSE false
  END;

  IF NOT source_available THEN
    RAISE EXCEPTION 'Background job source is outside the organizer scope or unavailable'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION gather_organizer_access.check_job_source() FROM PUBLIC;

CREATE TRIGGER gather_check_job_source
  BEFORE INSERT OR UPDATE OF organizer_id, type, payload, dedupe_key ON public.background_jobs
  FOR EACH ROW EXECUTE FUNCTION gather_organizer_access.check_job_source();

COMMIT;
