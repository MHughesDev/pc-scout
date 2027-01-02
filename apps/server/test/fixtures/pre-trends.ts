// Only for historical fixtures manually downgraded from a fresh test ledger.
export const dropTestTrends = `
  DROP TRIGGER trend_remove;
  DROP TRIGGER trend_commit;
  DROP TRIGGER trend_date_product;
  DROP TRIGGER trend_new_product;
  DROP TABLE trend_hours;
  DROP TABLE trend_products;
  DROP TABLE trend_progress;
`;
