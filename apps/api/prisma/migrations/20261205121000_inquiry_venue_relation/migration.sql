CREATE UNIQUE INDEX venues_organizer_id_id_key ON public.venues (organizer_id, id);
ALTER TABLE public.booking_requests ADD COLUMN venue_id uuid;
ALTER TABLE public.booking_requests ADD CONSTRAINT booking_requests_organizer_id_venue_id_fkey
  FOREIGN KEY (organizer_id, venue_id) REFERENCES public.venues (organizer_id, id)
  ON DELETE RESTRICT ON UPDATE NO ACTION;
CREATE INDEX booking_requests_organizer_id_venue_id_idx ON public.booking_requests (organizer_id, venue_id);
