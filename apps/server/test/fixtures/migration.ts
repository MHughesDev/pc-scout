import { DatabaseSync } from 'node:sqlite';
import { inventoryMigrations } from '../../src/inventory/database.js';
import { ValuationInputs } from '../../src/valuation/inputs.js';
import { BenchmarkLibrary } from '../../src/benchmarks/library.js';
import { pageSchema } from '../../src/saved/pages.js';
import { prioritySchema } from '../../src/saved/priority.js';

// Version 8 made alert *tables* mandatory. Rules are optional and can be empty.
// Valuation needs offers (v1). Benchmark rows require the catalog (v2).
export function* combinations(version: number) {
  for (const valuation of version >= 1 ? [false, true] : [false])
    for (const benchmarks of version >= 2 ? [false, true] : [false])
      for (const alerts of version >= 8 ? [false, true] : [false])
        yield { version, valuation, benchmarks, alerts };
}

export function historical(db: DatabaseSync, config: {
  version: number; valuation: boolean; benchmarks: boolean; alerts: boolean;
}) {
  const { version, valuation, benchmarks, alerts } = config;
  for (const sql of inventoryMigrations.slice(0, version)) db.exec(sql);
  db.exec('PRAGMA user_version=' + version);
  if (!version) return;
  db.exec(`
    INSERT INTO runs VALUES ('u1',10,20,'completed','part',1);
    INSERT INTO provider_runs VALUES ('u1','fixture','done',1,10,1,1,0,0);
    INSERT INTO offers(id,provider,external_id,first_ms,last_ms) VALUES(43,'fixture','kit',10,10);
    INSERT INTO observations VALUES(71,43,'u1',10,'Original Kit','part','memory','new','fixed',90,'USD','{}');
    UPDATE offers SET latest=71;`);
  if (version >= 2) db.exec(`
    INSERT INTO products VALUES(91,71,'{}');
    INSERT INTO product_keys VALUES('kit',91);
    INSERT INTO product_decisions VALUES(55,43,71,91,'fixture','{}',10,1);`);
  if (version >= 3) db.exec(`
    INSERT INTO hardware_releases VALUES('old','cpu','fixture',1);
    INSERT INTO hardware_models VALUES('old','chip','{}');
    INSERT INTO product_specifications VALUES(41,91,'size','8','fixture','test',8,10,1);`);
  if (version >= 4) db.exec("INSERT INTO provider_quality VALUES('u1','fixture',1,0,1,0,0,0,1,0,0,0,1,0,0,0,'{}')");
  if (version >= 5) db.exec("INSERT INTO deletion_watermarks VALUES('offers',700)");
  if (version >= 6) db.exec(pageSchema + prioritySchema + `
    INSERT INTO saved_searches VALUES('s','local',2,1,'private','{}',60,1,20,25,10,'pending',NULL,NULL);
    INSERT INTO saved_sources VALUES('s','fixture','u2',25,0,'pending');
    INSERT INTO scheduled_requests VALUES('fixture',10);
    INSERT INTO scheduled_cooldowns VALUES('fixture',30);
    INSERT INTO scheduled_pages_v1 VALUES('s',3,15);
    INSERT INTO scheduled_priorities_v1 VALUES('s','fixture',10,15,8,100);`);
  if (version >= 7) db.exec("UPDATE offers SET title_lower='original kit'");
  if (alerts) db.exec(`
    INSERT INTO alert_rules VALUES('s',2,'{}');
    INSERT INTO alert_watch VALUES('s',43,71,10,'seen',1);
    INSERT INTO alert_events VALUES(7,'s',43,71,'new',10,10,10,NULL,'original','{}');`);
  if (version >= 9) db.exec(`
    INSERT INTO collection_events VALUES('u1',10,'search');
    INSERT INTO daily_storage VALUES(1,10,4096);
    INSERT INTO http_outcomes VALUES('u1','fixture',1);
    INSERT INTO seller_scopes VALUES(43,0);`);
  if (valuation) {
    new ValuationInputs(db);
    db.exec(`
      INSERT INTO valuation_fx_v1 VALUES('USD','EUR',10,'fixture','0.8');
      INSERT INTO valuation_live_fx_v1 VALUES(1,10,10,'{}');
      INSERT INTO valuation_sales_v1 VALUES(71,43,10,90,'USD','fixture');
      INSERT INTO valuation_settlements_v1 VALUES(71,'digest','{}');
      INSERT INTO valuation_references_v1 VALUES(71,'estimate',10,1,90,'USD','fixture');
      INSERT INTO valuation_quotes_v1 VALUES(71,'ask','US',1,'{}','fixture','USD');`);
  }
  if (benchmarks) {
    new BenchmarkLibrary(db);
    db.exec("INSERT INTO benchmarks_v1 VALUES(91,'fixture','sample','unit',10,'{}')");
  }
}
