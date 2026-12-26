ALTER TYPE public.notification_type ADD VALUE 'event_day_updated';
ALTER TYPE public.notification_type ADD VALUE 'consultation_updated';
ALTER TYPE public.notification_type ADD VALUE 'day_change_declined';
ALTER TYPE public.notification_type ADD VALUE 'day_change_requested';
ALTER TYPE public.notification_type ADD VALUE 'booking_cancelled_by_customer';
ALTER TYPE public.notification_type ADD VALUE 'quotation_responded';

-- The queue owns retry state. This row records who was emailed and Resend's receipt.
CREATE TABLE public.notification_emails (
  notification_id UUID NOT NULL,
  recipient_email TEXT NOT NULL,
  resend_email_id TEXT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at TIMESTAMPTZ(6),

  CONSTRAINT notification_emails_pkey PRIMARY KEY (notification_id),
  CONSTRAINT notification_emails_resend_email_id_key UNIQUE (resend_email_id),
  CONSTRAINT notification_emails_notification_id_fkey FOREIGN KEY (notification_id)
    REFERENCES public.notifications(id) ON DELETE CASCADE ON UPDATE NO ACTION
);

ALTER TABLE public.notification_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.notification_emails FROM PUBLIC;
DO $$
DECLARE client_role text;
BEGIN
  FOREACH client_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = client_role) THEN
      EXECUTE format(
        'REVOKE ALL PRIVILEGES ON TABLE public.notification_emails FROM %I',
        client_role
      );
    END IF;
  END LOOP;
END $$;
