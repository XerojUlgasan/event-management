import { useState } from "react";
import { Button, Dialog, Select } from "@event-management/ui";
import { formatQuotationMoney as money } from "../../../../lib/utils/formatting/money";
import {
  keyOf,
  offer,
  listingName,
  type Product,
} from "../../../../lib/utils/catalog/customer-discovery";
import { Photo, ProductRow } from "./CatalogShowcase";

type Props = {
  products: Product[];
  view: (p: Product) => void;
  onClose: () => void;
};

export function useShortlist(profileId: string) {
  const storageKey = "salikha:catalog:saved:" + profileId;
  const [temporary, setTemporary] = useState(false);

  const [ids, setIds] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(
        window.localStorage.getItem(storageKey) ?? "[]",
      );

      return Array.isArray(saved)
        ? saved.filter((id) => typeof id === "string")
        : [];
    } catch {
      return [];
    }
  });

  function toggle(product: Product) {
    const id = keyOf(product);

    const next = ids.includes(id)
      ? ids.filter((key) => key !== id)
      : [...ids, id];

    setIds(next);

    try {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      setTemporary(true);
    }
  }

  return { ids, temporary, toggle };
}

export function Shortlist({
  products,
  view,
  onClose,
  remove,
  compare,
  temporary,
}: Props & {
  temporary: boolean;
  remove: (p: Product) => void;
  compare: (products: Product[]) => void;
}) {
  const packages = products.filter((p) => p.listing.collection === "packages");

  return (
    <Dialog
      title="Saved listings"
      className="discovery-dialog"
      onClose={onClose}
    >
      <div className="discovery-body">
        <h3>Your shortlist</h3>
        <p>
          {temporary
            ? "Browser storage is unavailable. Saves last until you leave this page."
            : "Saved on this browser."}
        </p>
        {packages.length < 2 && products.length > 0 && (
          <p>Save two packages to compare them.</p>
        )}
        {packages.length >= 2 && (
          <Button onClick={() => compare(packages)}>Compare packages</Button>
        )}
        {!products.length && (
          <p>Tap a heart to keep a package, service or venue here.</p>
        )}
        {products.map((p) => (
          <ProductRow
            key={keyOf(p)}
            product={p}
            view={view}
            remove={() => remove(p)}
          />
        ))}
      </div>
    </Dialog>
  );
}

export function ComparePackages({
  products,
  guests,
  view,
  onClose,
}: Props & { guests: number }) {
  const [chosen, setChosen] = useState([0, 1]);

  const pair = chosen.map((i) => offer(products[i], guests));

  const [a, b] = pair;
  const difference =
    a.fits && b.fits && a.minor != null && b.minor != null
      ? a.minor - b.minor
      : null;
  const lower = difference && difference > 0 ? b : a;

  return (
    <Dialog
      title="Package comparison"
      className="discovery-dialog discovery-compare"
      onClose={onClose}
    >
      <div className="discovery-body">
        <h3>Compare packages</h3>
        <p aria-live="polite">
          {difference == null
            ? "Check guest limits and pricing with the organizer."
            : difference === 0
              ? "Both packages cost the same."
              : (a.catalog.organizer.id === b.catalog.organizer.id
                  ? listingName(lower.listing)
                  : lower.catalog.organizer.name) +
                " costs " +
                money(Math.abs(difference)) +
                " less."}
          {!!guests && " Comparing for " + guests + " guests."}
        </p>
        <div className="discovery-pair">
          {pair.map((row, i) => {
            const {
              listing,
              location,
              catalog,
              capacity,
              price,
              extra,
              duration,
              included,
              fits,
            } = row;

            return (
              <section key={i}>
                <div>
                  {products.length > 2 && (
                    <Select
                      aria-label={"Package " + (i + 1)}
                      value={chosen[i]}
                      onChange={(e) =>
                        setChosen(
                          chosen.map((n, j) =>
                            i === j ? Number(e.target.value) : n,
                          ),
                        )
                      }
                    >
                      {products.map((p, n) => (
                        <option
                          key={keyOf(p)}
                          value={n}
                          disabled={n === chosen[1 - i]}
                        >
                          {p.listing.name} · {p.catalog.organizer.name}
                        </option>
                      ))}
                    </Select>
                  )}
                </div>
                <Photo src={listing.imageUrl} />
                <strong>{catalog.organizer.name}</strong>
                <h4>{listingName(listing)}</h4>
                <small>{location}</small>
                <div className="discovery-metrics">
                  <b>{fits ? price : "Guest count exceeds limit"}</b>
                  <span>{capacity}</span>
                  <span>{duration}</span>
                  {extra && <small>{extra}</small>}
                </div>
                <div>
                  <strong>Included</strong>
                  {included.length ? (
                    <ul>
                      {included.map((s) => (
                        <li key={s}>{s}</li>
                      ))}
                    </ul>
                  ) : (
                    <p>Ask the organizer for details.</p>
                  )}
                </div>
                <div>
                  {!!listing.contents?.exclusions.length && (
                    <>
                      <strong>Not included</strong>
                      <ul>
                        {listing.contents.exclusions.map((s, n) => (
                          <li key={n}>{s}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
                <Button onClick={() => view(row)}>View package</Button>
              </section>
            );
          })}
        </div>
      </div>
    </Dialog>
  );
}
