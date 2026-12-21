import type { ReactNode } from "react";
import type { QuotationItemInput } from "@event-management/contracts/quotations";
import { Icon } from "@event-management/ui";
import { formatPesosFromMinor } from "../../lib/utils/formatting/money";

export const quoteMoney = (value: number) =>
  formatPesosFromMinor(value).replace(/\.00$/, "");

const symbols = {
  package: "box",
  venue: "location",
  service: "spark",
  fee: "clipboard",
  discount: "minus",
} as const;

export function QuoteLine({
  item,
  amount,
  children,
}: {
  item: QuotationItemInput;
  amount: number | null;
  children?: ReactNode;
}) {
  return (
    <div className="bq-line">
      <span className="bq-tile">
        <Icon name={symbols[item.type]} size={19} />
      </span>
      <div>
        <b>{item.name}</b>
        <small>
          {item.type[0].toUpperCase() + item.type.slice(1)}
          {item.totalHours ? " · " + item.totalHours + " hours" : ""}
          {item.description ? " · " + item.description : ""}
        </small>
      </div>
      <strong>
        {amount === null
          ? "Pending"
          : (item.type === "discount" ? "−" : item.type === "fee" ? "+" : "") +
            quoteMoney(amount)}
      </strong>
      {children}
    </div>
  );
}
