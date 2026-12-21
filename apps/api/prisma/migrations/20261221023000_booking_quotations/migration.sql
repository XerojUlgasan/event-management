BEGIN;

-- DropForeignKey
ALTER TABLE "event_days_quotations" DROP CONSTRAINT "event_days_quotations_created_by_fkey";

-- DropForeignKey
ALTER TABLE "event_days_quotations" DROP CONSTRAINT "event_days_quotations_previous_same_day_fkey";

-- DropForeignKey
ALTER TABLE "messages" DROP CONSTRAINT "messages_quotation_id_fkey";

-- DropIndex
DROP INDEX "event_days_quotations_created_by_idx";

-- DropIndex
ALTER TABLE public.event_days_quotations DROP CONSTRAINT event_days_quotations_event_day_id_version_key;

-- DropIndex
DROP INDEX "event_days_quotations_previous_quotation_id_idx";

-- AlterTable
ALTER TABLE "event_days_quotations" DROP COLUMN "created_by",
DROP COLUMN "currency",
DROP COLUMN "previous_quotation_id",
DROP COLUMN "sent_at",
DROP COLUMN "status",
DROP COLUMN "superseded_at",
DROP COLUMN "terms",
DROP COLUMN "version",
ADD COLUMN     "booking_quotation_id" UUID NOT NULL,
ADD COLUMN     "day_snapshot" JSONB NOT NULL,
ADD COLUMN     "reviewed_at" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "booking_quotations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "booking_request_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "quotation_status" NOT NULL DEFAULT 'draft',
    "currency" "currency_code" NOT NULL DEFAULT 'PHP',
    "terms" TEXT,
    "previous_quotation_id" UUID,
    "down_payment_minor" BIGINT,
    "expiry_days" INTEGER DEFAULT 7,
    "customer_response" TEXT,
    "response_message" TEXT,
    "responded_at" TIMESTAMPTZ(6),
    "responded_by" UUID,
    "withdrawn_at" TIMESTAMPTZ(6),
    "created_by" UUID NOT NULL,
    "sent_at" TIMESTAMPTZ(6),
    "superseded_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_quotations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "booking_quotations_previous_quotation_id_idx" ON "booking_quotations"("previous_quotation_id");

-- CreateIndex
CREATE INDEX "booking_quotations_created_by_idx" ON "booking_quotations"("created_by");

-- CreateIndex
CREATE INDEX "booking_quotations_responded_by_idx" ON "booking_quotations"("responded_by");

-- CreateIndex
CREATE UNIQUE INDEX "booking_quotations_booking_request_id_version_key" ON "booking_quotations"("booking_request_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "booking_quotations_booking_request_id_id_key" ON "booking_quotations"("booking_request_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "event_days_quotations_booking_quotation_id_event_day_id_key" ON "event_days_quotations"("booking_quotation_id", "event_day_id");

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_quotation_id_fkey" FOREIGN KEY ("quotation_id") REFERENCES "booking_quotations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "booking_quotations" ADD CONSTRAINT "booking_quotations_booking_request_id_fkey" FOREIGN KEY ("booking_request_id") REFERENCES "booking_requests"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "booking_quotations" ADD CONSTRAINT "booking_quotations_previous_same_booking_fkey" FOREIGN KEY ("booking_request_id", "previous_quotation_id") REFERENCES "booking_quotations"("booking_request_id", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "booking_quotations" ADD CONSTRAINT "booking_quotations_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "booking_quotations" ADD CONSTRAINT "booking_quotations_responded_by_fkey" FOREIGN KEY ("responded_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "event_days_quotations" ADD CONSTRAINT "event_days_quotations_booking_quotation_id_fkey" FOREIGN KEY ("booking_quotation_id") REFERENCES "booking_quotations"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

ALTER TABLE public.booking_quotations
  ADD CHECK (version > 0),
  ADD CHECK (expiry_days IN (1,3,7,14,21)),
  ADD CHECK (down_payment_minor BETWEEN 1 AND 9007199254740991),
  ADD CHECK ((status = 'draft' AND sent_at IS NULL AND superseded_at IS NULL)
    OR (status = 'sent' AND sent_at IS NOT NULL AND superseded_at IS NULL)
    OR (status = 'superseded' AND sent_at IS NOT NULL AND superseded_at IS NOT NULL AND superseded_at >= sent_at)),
  ADD CHECK ((customer_response IS NULL AND responded_by IS NULL AND responded_at IS NULL
    AND response_message IS NULL AND withdrawn_at IS NULL)
    OR (customer_response IS NOT NULL AND customer_response IN ('accepted','declined','changes_requested')
      AND responded_by IS NOT NULL AND responded_at IS NOT NULL AND sent_at IS NOT NULL
      AND responded_at >= sent_at AND (expiry_days IS NULL OR responded_at < sent_at + expiry_days * interval '24 hours')
      AND (withdrawn_at IS NULL OR (customer_response = 'accepted' AND withdrawn_at >= responded_at))
      AND (customer_response <> 'changes_requested' OR coalesce(trim(response_message),'') <> '')));
CREATE UNIQUE INDEX booking_quotations_one_sent ON public.booking_quotations(booking_request_id) WHERE status='sent';
CREATE UNIQUE INDEX booking_quotations_one_draft ON public.booking_quotations(booking_request_id) WHERE status='draft';

CREATE FUNCTION public.enforce_booking_quotation_history() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'draft' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Delivered quotations cannot be deleted' USING ERRCODE='23514';
  END IF;
  IF NEW.previous_quotation_id IS NOT NULL AND NOT EXISTS (
    SELECT FROM public.booking_quotations WHERE id=NEW.previous_quotation_id AND version<NEW.version
  ) THEN RAISE EXCEPTION 'Invalid quotation predecessor' USING ERRCODE='23514'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'draft' THEN RAISE EXCEPTION 'Create a draft first' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id,NEW.version,NEW.booking_request_id) IS DISTINCT FROM (OLD.id,OLD.version,OLD.booking_request_id)
    OR OLD.status='superseded' THEN
    RAISE EXCEPTION 'Quotation identity and history are immutable' USING ERRCODE='23514';
  END IF;
  IF OLD.status='sent' THEN
    IF NEW.status='draft' OR (NEW.currency,NEW.terms,NEW.previous_quotation_id,NEW.created_by,
      NEW.created_at,NEW.sent_at,NEW.expiry_days,NEW.down_payment_minor) IS DISTINCT FROM
      (OLD.currency,OLD.terms,OLD.previous_quotation_id,OLD.created_by,
      OLD.created_at,OLD.sent_at,OLD.expiry_days,OLD.down_payment_minor)
      OR ((OLD.customer_response IS NOT NULL OR NEW.status='superseded') AND
        (NEW.customer_response,NEW.responded_by,NEW.responded_at,NEW.response_message) IS DISTINCT FROM
        (OLD.customer_response,OLD.responded_by,OLD.responded_at,OLD.response_message))
      OR (NEW.withdrawn_at IS DISTINCT FROM OLD.withdrawn_at AND
        (OLD.customer_response IS DISTINCT FROM 'accepted' OR OLD.withdrawn_at IS NOT NULL OR NEW.status <> 'sent'
         OR EXISTS (SELECT FROM public.inquiry_event_briefs WHERE booking_request_id=OLD.booking_request_id))) THEN
      RAISE EXCEPTION 'Delivered quotation and response are immutable' USING ERRCODE='23514';
    END IF;
    IF OLD.customer_response IS NULL AND NEW.customer_response IS NOT NULL AND NOT EXISTS (
      SELECT FROM public.booking_requests WHERE id=NEW.booking_request_id AND customer_id=NEW.responded_by
    ) THEN RAISE EXCEPTION 'Only the customer can respond' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.status='superseded' OR NEW.customer_response IS NOT NULL THEN
    RAISE EXCEPTION 'A draft must be sent before a decision' USING ERRCODE='23514';
  END IF;
  IF NEW.status='sent' AND (
    NOT EXISTS (SELECT FROM public.event_days_quotations WHERE booking_quotation_id=NEW.id)
    OR EXISTS (SELECT FROM public.event_days d LEFT JOIN public.event_days_quotations s
      ON s.event_day_id=d.id AND s.booking_quotation_id=NEW.id
      WHERE d.booking_request_id=NEW.booking_request_id AND
      ((d.status IN ('requested','postponed') AND s.reviewed_at IS NULL)
       OR (d.status NOT IN ('requested','postponed') AND s.id IS NOT NULL)))
    OR EXISTS (SELECT FROM public.event_days_quotations s JOIN public.event_days_quotations_items i ON i.quotation_id=s.id
      WHERE s.booking_quotation_id=NEW.id AND i.hourly_rate_minor IS NOT NULL AND i.total_hours IS NULL)
  ) THEN RAISE EXCEPTION 'Review each active day and hourly charge before sending' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER booking_quotations_history BEFORE INSERT OR UPDATE OR DELETE ON public.booking_quotations
  FOR EACH ROW EXECUTE FUNCTION public.enforce_booking_quotation_history();

CREATE OR REPLACE FUNCTION public.enforce_day_quotation_history() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE section public.event_days_quotations;
BEGIN
  IF TG_OP='UPDATE' AND (NEW.id,NEW.booking_quotation_id,NEW.event_day_id) IS DISTINCT FROM
      (OLD.id,OLD.booking_quotation_id,OLD.event_day_id) THEN
    RAISE EXCEPTION 'Section identity is immutable' USING ERRCODE='23514';
  END IF;
  section := CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
  IF NOT EXISTS (SELECT FROM public.booking_quotations h JOIN public.event_days d
    ON d.booking_request_id=h.booking_request_id WHERE h.id=section.booking_quotation_id
    AND h.status='draft' AND d.id=section.event_day_id FOR NO KEY UPDATE OF h)
  THEN RAISE EXCEPTION 'Sections must belong to a draft of the same booking' USING ERRCODE='23514'; END IF;
  RETURN section;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_day_quotation_item_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE day_id uuid; header_status public.quotation_status; quote_id uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.quotation_id <> OLD.quotation_id THEN
    RAISE EXCEPTION 'A quotation item cannot change its quotation' USING ERRCODE = '23514';
  END IF;
  quote_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.quotation_id ELSE NEW.quotation_id END;
  -- Serialize item writes with delivery. A cascade can only delete a draft header.
  SELECT q.event_day_id, h.status INTO day_id, header_status FROM public.event_days_quotations q
    JOIN public.booking_quotations h ON h.id=q.booking_quotation_id WHERE q.id = quote_id FOR NO KEY UPDATE OF h;
  IF TG_OP = 'DELETE' AND NOT FOUND THEN
    RETURN OLD;
  END IF;
  IF header_status IS DISTINCT FROM 'draft' THEN
    RAISE EXCEPTION 'Only drafts can change quotation items' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  PERFORM public.check_day_catalog_scope(day_id, NEW.package_id, NEW.venue_id, NEW.service_id);
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_day_quotation_review_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE header_status public.quotation_status; owner_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Quotation review history cannot be deleted' USING ERRCODE = '23514';
  END IF;

  SELECT h.status, b.organizer_id INTO header_status, owner_id
  FROM public.event_days_quotations q
  JOIN public.booking_quotations h ON h.id=q.booking_quotation_id
  JOIN public.event_days d ON d.id = q.event_day_id
  JOIN public.booking_requests b ON b.id = d.booking_request_id
  WHERE q.id = NEW.quotation_id FOR NO KEY UPDATE OF h;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' OR header_status IS DISTINCT FROM 'sent' THEN
      RAISE EXCEPTION 'New reviews must be pending on the current sent quotation' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF OLD.status <> 'pending' OR NEW.status = 'pending'
      OR ROW(NEW.id, NEW.quotation_id, NEW.change_type, NEW.previous_snapshot,
        NEW.current_snapshot, NEW.changed_by, NEW.created_at) IS DISTINCT FROM
        ROW(OLD.id, OLD.quotation_id, OLD.change_type, OLD.previous_snapshot,
        OLD.current_snapshot, OLD.changed_by, OLD.created_at) THEN
      RAISE EXCEPTION 'Only pending quotation reviews can be resolved and their snapshots are immutable' USING ERRCODE = '23514';
    END IF;
    IF NOT public.is_active_organizer_manager(owner_id, NEW.reviewed_by) THEN
      RAISE EXCEPTION 'Quotation review requires an active organizer manager' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_day_quotation_message() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE conversation_booking uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.quotation_id IS NOT NULL THEN
    IF ROW(NEW.quotation_id, NEW.conversation_id) IS DISTINCT FROM ROW(OLD.quotation_id, OLD.conversation_id) THEN
      RAISE EXCEPTION 'Delivered quotation message links are immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.quotation_id IS NOT NULL THEN
    SELECT booking_request_id INTO conversation_booking FROM public.conversations
      WHERE id = NEW.conversation_id FOR SHARE;
    IF NOT EXISTS (
      SELECT FROM public.booking_quotations q
      WHERE q.id = NEW.quotation_id AND q.booking_request_id = conversation_booking AND q.status = 'sent'
    ) THEN
      RAISE EXCEPTION 'A quotation message must deliver a sent quotation to its booking conversation' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.enforce_day_confirmation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE header_status public.quotation_status;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Confirmed event briefs are immutable' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (SELECT FROM public.event_days WHERE id = NEW.event_day_id
      AND booking_request_id = NEW.booking_request_id AND status = 'scheduled' FOR SHARE) THEN
    RAISE EXCEPTION 'Only a scheduled day can be confirmed' USING ERRCODE = '23514';
  END IF;
  SELECT h.status INTO header_status FROM public.event_days_quotations q
    JOIN public.booking_quotations h ON h.id=q.booking_quotation_id
    WHERE q.id = NEW.quotation_id AND q.event_day_id = NEW.event_day_id
      AND h.customer_response='accepted' AND h.withdrawn_at IS NULL FOR NO KEY UPDATE OF h;
  IF header_status IS DISTINCT FROM 'sent' OR EXISTS (
    SELECT FROM public.event_days_quotation_reviews WHERE quotation_id = NEW.quotation_id AND status = 'pending'
  ) THEN
    RAISE EXCEPTION 'Confirmation needs the current sent quotation with no pending reviews' USING ERRCODE = '23514';
  END IF;
  IF NOT public.is_active_organizer_manager(NEW.organizer_id, NEW.confirmed_by) THEN
    RAISE EXCEPTION 'Event day confirmation requires an active organizer manager' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

-- The server checks API authorization. Direct client access stays closed even when
-- Supabase default grants are present on newly created public objects.
DO $$
DECLARE
  target_table text;
  client_role text;
  target_function text;
BEGIN
  FOREACH target_table IN ARRAY ARRAY['booking_quotations'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', target_table);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', target_table);
    FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT FROM pg_roles WHERE rolname = client_role) THEN
        EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', target_table, client_role);
      END IF;
    END LOOP;
  END LOOP;
  FOREACH target_function IN ARRAY ARRAY['enforce_booking_quotation_history()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', target_function);
    FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      IF EXISTS (SELECT FROM pg_roles WHERE rolname = client_role) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %I', target_function, client_role);
      END IF;
    END LOOP;
  END LOOP;
END $$;

COMMIT;
