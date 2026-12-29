import {
  Button,
  CatalogThumbnail,
  Icon,
  Input,
  type IconName,
} from "@event-management/ui";
import { catalogMediaSrc } from "../../lib/data/catalog/media";
import "../../styles/catalog/catalog-choice-grid.css";

export type CatalogChoice = {
  id: string;
  name: string;
  /** Stored media URL. The icon shows when there is none. */
  imageUrl?: string | null;
  icon: IconName;
  subline?: string;
  selected: boolean;
  disabled?: boolean;
};

export function CatalogChoiceGrid({
  type,
  name,
  choices,
  onSelect,
  onPreview,
  invalid,
  describedBy,
  role,
  "aria-label": ariaLabel,
}: {
  type: "radio" | "checkbox";
  name: string;
  choices: CatalogChoice[];
  onPreview?: (id: string) => void;
  onSelect: (id: string, checked: boolean) => void;
  invalid?: boolean;
  describedBy?: string;
  /** Set with a label when no surrounding fieldset names the choices. */
  role?: "group" | "radiogroup";
  "aria-label"?: string;
}) {
  return (
    <div className="choice-grid" role={role} aria-label={ariaLabel}>
      {choices.map((choice) => (
        <div
          key={choice.id}
          className={`choice-card ${choice.selected ? "is-selected" : ""}`}
        >
          <label className="choice-card-select">
            <Input
              variant="plain"
              type={type}
              name={name}
              checked={choice.selected}
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              disabled={choice.disabled}
              onChange={(event) => onSelect(choice.id, event.target.checked)}
            />
            <span className="choice-art">
              {choice.imageUrl ? (
                <CatalogThumbnail src={catalogMediaSrc(choice.imageUrl)} />
              ) : (
                <Icon name={choice.icon} />
              )}
            </span>
            <span className="choice-card-copy">
              <strong>{choice.name}</strong>
              {choice.subline && <small>{choice.subline}</small>}
            </span>
          </label>
          {onPreview && (
            <Button
              variant="plain"
              className="choice-inspect"
              icon="eye"
              aria-label={"Preview " + choice.name}
              title={"Preview " + choice.name}
              onClick={() => onPreview(choice.id)}
            />
          )}
        </div>
      ))}
    </div>
  );
}
