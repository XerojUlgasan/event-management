export type CatalogCopy = {
  name: string;
  description: string;
  images: readonly { file: string }[];
};
