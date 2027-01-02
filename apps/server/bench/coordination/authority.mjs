// Synthetic local state machine. Only the harness owns the connection.
// Never run this DDL in the inventory database.
export const ttl = 90_000;
export function seed(db, jobs, slots) {
  if (![jobs, slots].every(n => Number.isSafeInteger(n) && n > 0 && n <= 2048)) throw Error('Invalid trial size');
  db.exec(`
    PRAGMA synchronous=FULL;
    CREATE TABLE quota(id INTEGER PRIMARY KEY, capacity INTEGER, spent INTEGER, clock INTEGER) STRICT;
    CREATE TABLE jobs(id INTEGER PRIMARY KEY, allowed INTEGER DEFAULT 1, generation INTEGER DEFAULT 0,
      owner TEXT, expires INTEGER, sent INTEGER DEFAULT 0) STRICT;
    CREATE TABLE outbox(id INTEGER PRIMARY KEY REFERENCES jobs(id), generation INTEGER, owner TEXT,
      price INTEGER, accepted INTEGER, delivered INTEGER) STRICT;
  `);
  db.prepare('INSERT INTO quota VALUES(1,?,0,0)').run(slots);
  const insert = db.prepare('INSERT INTO jobs(id) VALUES(?)');
  for (let id = 1; id <= jobs; id++) insert.run(id);
}

export function authority(db, clock) {
  let online = true;

  function atomic(action) {
    if (!online) throw Error('Authority unavailable');
    db.exec('BEGIN IMMEDIATE');
    try {
      const now = clock();
      if (!Number.isSafeInteger(now) || !db.prepare('UPDATE quota SET clock=? WHERE clock<=?').run(now, now).changes)
        throw Error('Clock moved backward');
      const result = action(now);
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const open = db.prepare('SELECT * FROM jobs WHERE id=? AND allowed=1 AND NOT EXISTS (SELECT 1 FROM outbox WHERE id=jobs.id)');
  function current({ id, generation, owner }, now) {
    const row = open.get(id);
    return row && row.expires > now && row.generation === generation && row.owner === owner ? row : undefined;
  }

  return {
    partition(blocked) { online = !blocked; },
    claim(id, owner) {
      if (owner !== 'a' && owner !== 'b') throw Error('Unknown worker');
      return atomic(now => {
        const row = open.get(id);
        if (!row || (row.expires !== null && row.expires > now)) return;
        if (!db.prepare('UPDATE quota SET spent=spent+1 WHERE spent<capacity').run().changes) return;
        const generation = row.generation + 1;
        db.prepare('UPDATE jobs SET owner=?,generation=?,expires=?,sent=0 WHERE id=?')
          .run(owner, generation, now + ttl, id);
        return { id, owner, generation };
      });
    },
    dispatch(ticket) {
      return atomic(now => {
        const live = current(ticket, now);
        if (!live || live.sent) return false;
        db.prepare('UPDATE jobs SET sent=1 WHERE id=?').run(ticket.id);
        return true;
      });
    },
    revoke(id) {
      atomic(() => db.prepare('UPDATE jobs SET allowed=0,generation=generation+1 WHERE id=?').run(id));
    },
    accept(ticket, price) {
      if (!Number.isSafeInteger(price) || price <= 0) throw Error('Invalid synthetic result');
      return atomic(now => {
        const { id, owner, generation } = ticket;
        const prior = db.prepare('SELECT * FROM outbox WHERE id=?').get(id);
        if (prior && prior.owner === owner && prior.generation === generation) {
          if (prior.price !== price) throw Error('Conflicting retry');
          return 'duplicate';
        }
        if (!current(ticket, now)?.sent) return 'stale';
        db.prepare('INSERT INTO outbox VALUES(?,?,?,?,?,NULL)').run(id, generation, owner, price, now);
        return 'accepted';
      });
    },
    next() {
      return atomic(() => db.prepare('SELECT * FROM outbox WHERE delivered IS NULL ORDER BY id LIMIT 1').get());
    },
    acknowledge(id, generation) {
      return atomic(now => db.prepare('UPDATE outbox SET delivered=? WHERE id=? AND generation=? AND delivered IS NULL')
        .run(now, id, generation).changes === 1);
    },
    report() {
      return atomic(() => ({ ...db.prepare('SELECT capacity,spent FROM quota').get(),
        ...db.prepare(`SELECT count(*) AS accepted, count(delivered) AS delivered,
          max(delivered-accepted) AS maxRecoveryLagMs FROM outbox`).get() }));
    },
  };
}
