ALTER TABLE "venues" ADD COLUMN "fixed_price_pesos" INTEGER;
ALTER TABLE "venues" ADD CONSTRAINT "venues_fixed_price_pesos_positive" CHECK ("fixed_price_pesos" > 0);
