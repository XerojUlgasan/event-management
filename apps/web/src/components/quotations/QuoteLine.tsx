import type { ReactNode } from "react";
import type { QuotationItemInput } from "@event-management/contracts/quotations";
import { Icon } from "@event-management/ui";
import { catalogPlaceholderIcons } from "../../lib/utils/formatting/catalog-icons";
import { formatQuotationMoney } from "../../lib/utils/formatting/money";

import { quotationLineRate } from "./quotation-lines";

const symbols = {
  ...catalogPlaceholderIcons,
  fee: "clipboard",
  discount: "minus",
} as const;

export function QuoteLine({
  item,
  amount,
  children,
  thumbnail,
  indented = false,
}: {
  item: QuotationItemInput;
  amount: number | null;
  children?: ReactNode;
  thumbnail?: ReactNode;
  indented?: boolean;
}) {
  const rate = quotationLineRate(item);

  return (
    <div className={indented ? "bq-line bq-line-extra" : "bq-line"}>
      {!indented && (
        <span className="bq-tile">
          {thumbnail}
          <Icon name={symbols[item.type]} size={19} />
        </span>
      )}
      <div>
        <b>{item.name}</b>
        {rate ? (
          <span className="bq-line-rate">{rate}</span>
        ) : item.totalHours ? (
          <small>{item.totalHours} hours</small>
        ) : null}
        {item.description && <small>{item.description}</small>}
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
