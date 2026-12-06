-- Media cleanup also checks thumbnails held by sent inquiry cards.
CREATE INDEX messages_shared_catalog_photo_idx
  ON messages ((shared_catalog->>'photoUrl'))
  WHERE shared_catalog IS NOT NULL;
