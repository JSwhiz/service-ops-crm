-- Only the catalogue valuation changes. Movement snapshots stay immutable.
CREATE OR REPLACE FUNCTION reconcile_inventory_current_unit_prices()
RETURNS void AS $$
BEGIN
    -- Wait for in-flight postings before taking the snapshot used below.
    LOCK TABLE "inventory_items" IN EXCLUSIVE MODE;
    WITH prices AS (
        SELECT item."id", latest."unitPriceSnapshot" AS price
        FROM "inventory_items" AS item
        LEFT JOIN LATERAL (
            SELECT movement."unitPriceSnapshot"
            FROM "inventory_movements" AS movement
            WHERE movement."inventoryItemId" = item."id"
              AND movement."movementType" = 'receipt'
              AND movement."status" = 'applied'
            ORDER BY movement."createdAt" DESC, movement."id" DESC
            LIMIT 1
        ) AS latest ON true
    )
    UPDATE "inventory_items" AS item
    SET "currentUnitPrice" = prices.price
    FROM prices
    WHERE item."id" = prices."id"
      AND item."currentUnitPrice" IS DISTINCT FROM prices.price;
END;
$$ LANGUAGE plpgsql;

REVOKE ALL ON FUNCTION reconcile_inventory_current_unit_prices() FROM PUBLIC;

SELECT reconcile_inventory_current_unit_prices();
