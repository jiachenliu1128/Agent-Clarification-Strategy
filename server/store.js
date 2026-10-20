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
  const saveChat = db.prepare(`
    INSERT INTO conversations (session_id, scenario_id, strategy, messages_json)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(session_id, scenario_id) DO UPDATE SET
      messages_json = excluded.messages_json,
      updated_at = CURRENT_TIMESTAMP
  `);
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
    ...(m.auto !== undefined ? { auto: m.auto } : {}),
  })));
  return {
    db,
    saveConversation(sessionId, scenarioId, strategy, messages) {
      saveChat.run(sessionId, scenarioId, strategy, serializeMessages(messages));
    },
    saveReflection(sessionId, scenarioId, strategy, messages, ratings, comment) {
      db.exec('BEGIN IMMEDIATE');
      try {
        saveChat.run(sessionId, scenarioId, strategy, serializeMessages(messages));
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
