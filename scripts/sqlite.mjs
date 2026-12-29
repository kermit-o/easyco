import {DatabaseSync} from 'node:sqlite';
import {readdirSync,readFileSync} from 'node:fs';

// Local adapter for the same prepared statements and atomic batches used by D1.
export function database(filename=':memory:') {
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA foreign_keys = ON');
  const migrations = readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort();
  const version = db.prepare('PRAGMA user_version').get().user_version;
  for (const [index,file] of migrations.entries()) {
    if (index<version) continue;
    db.exec('BEGIN;\n'+readFileSync('drizzle/'+file,'utf8')+'\nPRAGMA user_version='+(index+1)+'; COMMIT;');
  }
  return {
    prepare(sql) {
      const stmt=db.prepare(sql);
      return {bind(...values) {
        return {
          first:()=>stmt.get(...values),
          run:()=>({meta:stmt.run(...values)}),
          exec:()=>stmt.columns().length ? {results:stmt.all(...values)} : {meta:stmt.run(...values)}
        };
      }};
    },
    batch(statements) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const results=statements.map(s=>s.exec());
        db.exec('COMMIT');
        return results;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    close:()=>db.close()
  };
}
