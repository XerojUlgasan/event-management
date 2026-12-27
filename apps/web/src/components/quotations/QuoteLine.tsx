import type { ReactNode } from "react";
import type { QuotationItemInput } from "@event-management/contracts/quotations";
import { Icon } from "@event-management/ui";
import { catalogPlaceholderIcons } from "../../lib/utils/formatting/catalog-icons";
import { formatQuotationMoney } from "../../lib/utils/formatting/money";

const symbols = {
  ...catalogPlaceholderIcons,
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
            formatQuotationMoney(amount)}
      </strong>
      {children}
    </div>
  );
}
