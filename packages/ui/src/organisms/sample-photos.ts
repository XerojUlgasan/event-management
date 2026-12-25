import type { CatalogPhoto } from "./PhotoGallery";

/** Offline placeholder artwork for stories; not part of the public exports. */
function art(from: string, to: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="400" height="300" fill="url(#g)"/><circle cx="290" cy="90" r="46" fill="#fff" opacity=".35"/><path d="M0 300 130 150l90 100 60-55 120 105Z" fill="#000" opacity=".18"/></svg>`;

  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export const samplePhotos: CatalogPhoto[] = [
  { id: "cake", url: art("#77263f", "#d98f6c"), alt: "Debut cake at night" },
  { id: "ballroom", url: art("#b9a58c", "#f0e6d8"), alt: "Ballroom tables" },
  { id: "settings", url: art("#8d7f99", "#e7dbe6"), alt: "Table settings" },
  { id: "stage", url: art("#4a1d4f", "#d0518c"), alt: "Lit event stage" },
];
