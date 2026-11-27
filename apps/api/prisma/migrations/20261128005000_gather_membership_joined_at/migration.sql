ALTER TABLE public.organizer_memberships
  ADD COLUMN joined_at timestamptz(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;
