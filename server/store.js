import { mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openStudyStore(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  if (path !== ':memory:') chmodSync(path, 0o600);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS conversations (
      session_id TEXT NOT NULL,
      scenario_id TEXT NOT NULL,
      strategy TEXT NOT NULL,
      messages_json TEXT NOT NULL,
      end_reason TEXT,
      ended_at TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      error_count INTEGER NOT NULL DEFAULT 0,
      last_error_status INTEGER,
      started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (session_id, scenario_id)
    );
    CREATE TABLE IF NOT EXISTS reflections (
      session_id TEXT NOT NULL,
      scenario_id TEXT NOT NULL,
      ratings_json TEXT NOT NULL,
      comment TEXT NOT NULL,
      submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (session_id, scenario_id),
      FOREIGN KEY (session_id, scenario_id) REFERENCES conversations(session_id, scenario_id)
    );
  `);
  // Existing pilot databases already have conversations; add columns without deleting their rows.
  const columns = new Set(db.prepare('PRAGMA table_info(conversations)').all().map(column => column.name));
  for (const [name, definition] of Object.entries({
    end_reason: 'TEXT', ended_at: 'TEXT', retry_count: 'INTEGER NOT NULL DEFAULT 0',
    error_count: 'INTEGER NOT NULL DEFAULT 0', last_error_status: 'INTEGER',
  })) if (!columns.has(name)) db.exec(`ALTER TABLE conversations ADD COLUMN ${name} ${definition}`);
  const saveChat = db.prepare(`
    INSERT INTO conversations (session_id, scenario_id, strategy, messages_json)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(session_id, scenario_id) DO UPDATE SET
      messages_json = excluded.messages_json,
      end_reason = NULL,
      ended_at = NULL,
      updated_at = CURRENT_TIMESTAMP
  `);
  const markEnd = db.prepare('UPDATE conversations SET end_reason = ?, ended_at = CURRENT_TIMESTAMP WHERE session_id = ? AND scenario_id = ?');
  const markRetry = db.prepare('UPDATE conversations SET retry_count = retry_count + 1 WHERE session_id = ? AND scenario_id = ?');
  const markError = db.prepare('UPDATE conversations SET error_count = error_count + 1, last_error_status = ? WHERE session_id = ? AND scenario_id = ?');
  const saveSurvey = db.prepare(`
    INSERT INTO reflections (session_id, scenario_id, ratings_json, comment)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(session_id, scenario_id) DO UPDATE SET
      ratings_json = excluded.ratings_json,
      comment = excluded.comment,
      submitted_at = CURRENT_TIMESTAMP
  `);
  const serializeMessages = messages => JSON.stringify(messages.map(m => ({
    role: m.role, text: m.text,
    ...(m.questions !== undefined ? { questions: m.questions } : {}),
    ...(m.refusedQuestion !== undefined ? { refusedQuestion: m.refusedQuestion } : {}),
    ...(m.action !== undefined ? { action: m.action } : {}),
    ...(m.finished !== undefined ? { finished: m.finished } : {}),
    ...(m.auto !== undefined ? { auto: m.auto } : {}),
  })));
 const participantDb = db;
 participantDb.exec('CREATE TABLE IF NOT EXISTS participants (participant_id TEXT PRIMARY KEY, nickname TEXT NOT NULL)');
 if(!db.prepare('PRAGMA table_info(participants)').all().some(column=>column.name==='conditions_json'))db.exec('ALTER TABLE participants ADD COLUMN conditions_json TEXT');
  return {
    db,
    bindConditions(id,conditions) {
      const existing=db.prepare('SELECT conditions_json FROM participants WHERE participant_id=?').get(id);
      if(existing?.conditions_json){
        const saved=JSON.parse(existing.conditions_json);
        if(Object.keys(conditions).some(key=>saved[key]!==conditions[key]))throw new Error('Scenario conditions do not match this participant.');
        return;
      }
      const previous=db.prepare('SELECT scenario_id,strategy FROM conversations WHERE session_id=?').all(id);
      if(previous.some(row=>conditions[row.scenario_id]!==row.strategy))throw new Error('Scenario conditions do not match existing conversations.');
      db.prepare("INSERT INTO participants (participant_id,nickname,conditions_json) VALUES (?,'',?) ON CONFLICT(participant_id) DO UPDATE SET conditions_json=excluded.conditions_json").run(id,JSON.stringify(conditions));
    },
    saveParticipant(id,nickname) { participantDb.prepare('INSERT INTO participants (participant_id,nickname) VALUES (?,?) ON CONFLICT(participant_id) DO UPDATE SET nickname=excluded.nickname').run(id,nickname); },
    saveConversation(sessionId, scenarioId, strategy, messages) {
      saveChat.run(sessionId, scenarioId, strategy, serializeMessages(messages));
    },
    recordRetry(sessionId, scenarioId) { markRetry.run(sessionId, scenarioId); },
    recordError(sessionId, scenarioId, status) { markError.run(status, sessionId, scenarioId); },
    endConversation(sessionId, scenarioId, strategy, messages, reason) {
      db.exec('BEGIN IMMEDIATE');
      try {
        saveChat.run(sessionId, scenarioId, strategy, serializeMessages(messages));
        markEnd.run(reason, sessionId, scenarioId);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    saveReflection(sessionId, scenarioId, strategy, messages, ratings, comment, reason) {
      db.exec('BEGIN IMMEDIATE');
      try {
        saveChat.run(sessionId, scenarioId, strategy, serializeMessages(messages));
        if (reason) markEnd.run(reason, sessionId, scenarioId);
        saveSurvey.run(sessionId, scenarioId, JSON.stringify(ratings), comment);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close() { db.close(); },
  };
}
