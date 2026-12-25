type CatalogRecord = {
  id: string;
  slug: string;
  name: string;
  description: string;
  thumbnail_media_id: string | null;
};

export function catalogReference(record: CatalogRecord) {
  return {
    id: record.id,
    slug: record.slug,
    name: record.name,
    description: record.description,
    imageUrl: record.thumbnail_media_id
      ? `/v1/catalog-media/${record.thumbnail_media_id}`
      : null,
  };
}
