import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
export const databasePath = fileURLToPath(new URL('../data/study.sqlite', import.meta.url));
export function openStore(path = databasePath) {
 if(path !== ':memory:') mkdirSync(dirname(path), { recursive:true, mode:0o700 });
 const db = new DatabaseSync(path);
 db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS results (
   participant_id TEXT NOT NULL, scenario TEXT NOT NULL,
   condition TEXT NOT NULL, result_json TEXT NOT NULL,
   submitted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
   PRIMARY KEY(participant_id,scenario)
 ) STRICT;`);
 const participantDb = db;
 participantDb.exec('CREATE TABLE IF NOT EXISTS participants (participant_id TEXT PRIMARY KEY, nickname TEXT NOT NULL)');
 return {
  saveParticipant(id,nickname) { participantDb.prepare('INSERT INTO participants (participant_id,nickname) VALUES (?,?) ON CONFLICT(participant_id) DO UPDATE SET nickname=excluded.nickname').run(id,nickname); },
  save(participantId,result) {
   const json=JSON.stringify(result);
   const previous=db.prepare('SELECT result_json FROM results WHERE participant_id=? AND scenario=?').get(participantId,result.scenario);
   if(previous && previous.result_json!==json) { const e=new Error('This scenario was already submitted with different answers.');e.status=409;throw e; }
   if(!previous)db.prepare('INSERT INTO results(participant_id,scenario,condition,result_json) VALUES (?,?,?,?)').run(participantId,result.scenario,result.condition,json);
   return {saved:true,completedScenarios:db.prepare('SELECT count(*) AS n FROM results WHERE participant_id=?').get(participantId).n};
  },
  export() {return db.prepare('SELECT results.*, participants.nickname FROM results LEFT JOIN participants USING (participant_id) ORDER BY submitted_at,participant_id,scenario').all().map(({result_json,...row})=>({...row,result:JSON.parse(result_json)}));},
  close(){db.close();},
 };
}
