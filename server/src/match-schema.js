'use strict';
function requireMatchPairSchema(db) {
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='ivr_matches'").get()?.sql || '';
  const digitsOnly = /match_number\s+NOT\s+GLOB/i.test(sql);
  const columns = db.prepare('PRAGMA table_info(ivr_matches)').all();
  const pair = db.prepare('PRAGMA index_list(ivr_matches)').all().some(index => {
    if (!index.unique || index.partial) return false;
    const fields = db.prepare(`PRAGMA index_info("${index.name.replaceAll('"','""')}")`).all().map(row => row.name);
    return fields.length === 2 && fields[0] === 'match_number' && fields[1] === 'round_number';
  });
  if (digitsOnly || columns.find(row=>row.name==='id')?.type.toUpperCase() !== 'INTEGER' || !columns.find(row=>row.name==='round_number')?.notnull || !pair) {
    throw new Error('Match schema requires offline migration: php deploy/db/migrate/match-round.php /path/freeplay.sqlite --apply --offline; see docs/match-identifiers.md');
  }
}
module.exports = {requireMatchPairSchema};
