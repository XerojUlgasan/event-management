type ItemBlockers = {
  blockers: readonly string[];
  repairablePrice: boolean;
};

export function classifyQuotationPreparationBlockers(input: {
  closed: boolean;
  packageServiceTimeBlocker?: string;
  items: readonly ItemBlockers[];
}) {
  const hard = new Set<string>();

  if (input.closed) hard.add("This event day is closed for quotation");

  if (input.packageServiceTimeBlocker)
    hard.add(input.packageServiceTimeBlocker);

  for (const item of input.items) {
    for (const message of item.blockers)
      if (!item.repairablePrice) hard.add(message);
  }

  return [...hard];
}
