BEGIN;

-- Authorize supporting-document extraction and embedding under the same
-- organizer as the document or chunk referenced by the job.
ALTER POLICY gather_job_source ON public.background_jobs
  WITH CHECK (
    CASE type
      WHEN 'embed_package' THEN EXISTS (
        SELECT FROM public.packages AS source WHERE source.id = (background_jobs.payload->>'packageId')::uuid
      )
      WHEN 'embed_service' THEN EXISTS (
        SELECT FROM public.services AS source WHERE source.id = (background_jobs.payload->>'serviceId')::uuid
      )
      WHEN 'extract_supporting_document' THEN EXISTS (
        SELECT FROM public.supporting_documents AS source WHERE source.id = (background_jobs.payload->>'documentId')::uuid
      )
      WHEN 'embed_document_chunk' THEN EXISTS (
        SELECT FROM public.supporting_document_chunks AS source WHERE source.id = (background_jobs.payload->>'chunkId')::uuid
      )
      WHEN 'process_image_message' THEN EXISTS (
        SELECT FROM public.messages AS source
        WHERE source.id = (background_jobs.payload->>'messageId')::uuid
          AND source.conversation_id = (background_jobs.payload->>'conversationId')::uuid
      )
      ELSE false
    END
  );

COMMIT;
