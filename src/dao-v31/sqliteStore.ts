import { existsSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DatabaseSync, SQLInputValue, SQLOutputValue } from 'node:sqlite';
import { DAO_PROJECTION_VERSION } from '../contracts/dao-v31/index.ts';
import type {
  AgentAccountabilityLedger, CommitRecord, DaoEnv, DaoOperationId, DaoScope, DaoStreamFrames, DataConsent, JsonObject,
  IdempotencyResult, ProjectionCheckpoint, ProvenanceRecord, SystemEvent, TaskRecord, TaskStatus,
} from '../contracts/dao-v31/index.ts';
import type {
  CollectionIdentity, ConsentedEntity, DataLayer, HistoryEntry, M1PersistencePort, M1ReadTransaction,
  M1WriteTransaction, MemoryGovernanceEntry, RuntimeNotification, RuntimeRecord, Tombstone,
} from './m1Types.ts';
import { conflict, DaoError, denied } from './errors.ts';
import { sameScope } from './sessionAuth.ts';
import { openDatabase, scopeColumns, SQLITE_SCHEMA_VERSION } from './sqliteSchema.ts';
import { grantKey } from './m1Types.ts';
import { memoryTerms } from './trackTypes.ts';
import type { AppraisalJob, CircuitState, MemoryCandidate, MemoryQuery, TrackMetrics } from './trackTypes.ts';
import type { TaskControl, TaskReceipt, TaskTransition } from './taskTypes.ts';
import { matchesReceipt, TASK_ACCEPTOR, TASK_REVIEWER } from './taskPolicy.ts';
import type { ChatTurn } from './chatTypes.ts';
import type { ExperimentRecord, Promotion, ReplayRun } from './m5Types.ts';

const filter = 'owner_id = ? AND env = ? AND character_id = ? AND session_id = ?';
const scopeValues = (scope: DaoScope) => [scope.ownerId, scope.env, scope.characterId, scope.sessionId] as const;
const parse = <T,>(value: SQLOutputValue): T => JSON.parse(String(value)) as T;
const queues = new Map<string, Promise<unknown>>();

function serial<T>(path: string, work: () => Promise<T> | T): Promise<T> {
  const result = (queues.get(path) ?? Promise.resolve()).then(work, work);
  queues.set(path, result);
  const release = () => { if (queues.get(path) === result) queues.delete(path); };
  void result.then(release, release);
  return result;
}

class ScopedTransaction implements M1WriteTransaction {
  readonly scope: DaoScope;
  readonly #db: DatabaseSync;
  readonly #keys: ReturnType<typeof scopeValues>;
  readonly #writable: boolean;
  #active = true;

  constructor(db: DatabaseSync, scope: DaoScope, writable: boolean) {
    this.#db = db;
    this.scope = scope;
    this.#keys = scopeValues(scope);
    this.#writable = writable;
  }

  finish() { this.#active = false; }

  #statement(sql: string) {
    if (!this.#active) throw new Error('The DAO transaction has ended');
    return this.#db.prepare(sql);
  }

  #rows(sql: string, ...values: SQLInputValue[]) {
    return this.#statement(sql).all(...this.#keys, ...values);
  }

  #one(sql: string, ...values: SQLInputValue[]) {
    return this.#statement(sql).get(...this.#keys, ...values);
  }

  #oneBody<T>(sql: string, ...values: SQLInputValue[]): T | null {
    const result = this.#one(sql, ...values);
    return result ? parse<T>(result.body) : null;
  }

  #bodies<T>(sql: string, ...values: SQLInputValue[]): readonly T[] {
    return this.#rows(sql, ...values).map((row) => parse<T>(row.body));
  }

  #run(sql: string, ...values: SQLInputValue[]) {
    return this.#writeStatement(sql).run(...this.#keys, ...values);
  }

  #writeStatement(sql: string) {
    if (!this.#writable) throw new Error('DAO read transactions cannot modify data');
    return this.#statement(sql);
  }

  #verify(scope: DaoScope) {
    if (!sameScope(this.scope, scope)) throw new DaoError(403, 'SCOPE_MISMATCH', 'Repository scope mismatch');
  }

  async getConsentVersion() {
    return Number(this.#one(`SELECT consent_version FROM scopes WHERE ${filter}`)?.consent_version ?? 0);
  }

  async listConsents() {
    return this.#bodies<DataConsent>(`SELECT body FROM consents WHERE ${filter} ORDER BY grant_key`);
  }

  async updateConsent(expectedVersion: number, consent: DataConsent) {
    this.#verify(consent.scope);
    if (consent.consentVersion !== expectedVersion + 1
      || this.#writeStatement(`UPDATE scopes SET consent_version = ? WHERE ${filter} AND consent_version = ?`)
        .run(consent.consentVersion, ...this.#keys, expectedVersion).changes !== 1) {
      throw new DaoError(409, 'CONSENT_VERSION_MISMATCH', 'Consent version changed');
    }
    this.#run(`INSERT INTO consents (${scopeColumns}, grant_key, body) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (${scopeColumns}, grant_key) DO UPDATE SET body = excluded.body`,
    grantKey(consent), JSON.stringify(consent));
  }

  runtime() {
    const record = this.#one(`SELECT runtime FROM scopes WHERE ${filter}`)?.runtime;
    return record ? parse<RuntimeRecord>(record) : null;
  }

  setRuntime(record: RuntimeRecord) {
    this.#writeStatement(`UPDATE scopes SET runtime = ? WHERE ${filter}`).run(JSON.stringify(record), ...this.#keys);
  }

  async getEvent(eventId: string) {
    return this.#oneBody<SystemEvent>(`SELECT body FROM events WHERE ${filter} AND event_id = ?`, eventId);
  }

  async listEvents(afterSequence: number, limit: number) {
    return this.#bodies<SystemEvent>(`SELECT body FROM events WHERE ${filter} AND sequence > ? ORDER BY sequence LIMIT ?`, afterSequence, limit);
  }

  async appendEvent(event: SystemEvent) {
    this.#verify(event.scope);
    this.#run(`INSERT INTO events (${scopeColumns}, event_id, sequence, body) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      event.eventId, event.sequence, JSON.stringify(event));
  }

  setEventFingerprint(eventId: string, fingerprint: string) {
    const write = this.#writeStatement(`UPDATE events SET fingerprint = ? WHERE ${filter} AND event_id = ? AND fingerprint = ''`);
    if (write.run(fingerprint, ...this.#keys, eventId).changes !== 1) throw conflict('Event fingerprint is immutable after assignment');
  }

  async getCommit(eventId: string, projectionVersion: string) {
    return this.#oneBody<CommitRecord>(`SELECT body FROM commits WHERE ${filter} AND event_id = ? AND projection_version = ?`, eventId, projectionVersion);
  }

  async appendCommit(commit: CommitRecord) {
    this.#verify(commit.scope);
    this.#run(`INSERT INTO commits (${scopeColumns}, event_id, projection_version, body) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      commit.eventId, commit.projectionVersion, JSON.stringify(commit));
  }

  history(after: number, limit: number) {
    return this.#rows(`
      SELECT events.body AS event, commits.body AS commit_body, events.fingerprint FROM events
      JOIN commits USING (${scopeColumns}, event_id)
      WHERE ${filter} AND events.sequence > ? AND commits.projection_version = ?
      ORDER BY events.sequence LIMIT ?
    `, after, DAO_PROJECTION_VERSION, limit).map((row): HistoryEntry => ({
      event: parse<SystemEvent>(row.event),
      commit: parse<CommitRecord>(row.commit_body),
      fingerprint: String(row.fingerprint),
    }));
  }

  async getLatestCheckpoint(projectionVersion: string, atOrBefore: number) {
    return this.#oneBody<ProjectionCheckpoint>(`SELECT body FROM checkpoints
      WHERE ${filter} AND projection_version = ? AND sequence <= ? ORDER BY sequence DESC LIMIT 1`,
    projectionVersion, atOrBefore);
  }

  async saveCheckpoint(checkpoint: ProjectionCheckpoint) {
    this.#verify(checkpoint.scope);
    this.#run(`INSERT INTO checkpoints (${scopeColumns}, projection_version, sequence, body) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      checkpoint.projectionVersion, checkpoint.sequence, JSON.stringify(checkpoint));
  }

  entity(entityId: string) {
    return this.#oneBody<ConsentedEntity>(`SELECT body FROM entities WHERE ${filter} AND entity_id = ?`, entityId);
  }

  entities(layer?: DataLayer) {
    if (layer) return this.#bodies<ConsentedEntity>(`SELECT body FROM entities WHERE ${filter} AND layer = ? ORDER BY sequence, entity_id`, layer);
    return this.#bodies<ConsentedEntity>(`SELECT body FROM entities WHERE ${filter} ORDER BY sequence, entity_id`);
  }

  insertEntity(entity: ConsentedEntity) {
    if (this.tombstone(entity.ref.entityId)) throw conflict('Entity was permanently deleted');
    this.#run(`INSERT INTO entities (${scopeColumns}, entity_id, layer, sequence, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      entity.ref.entityId, entity.layer, entity.sequence, JSON.stringify(entity));
    if (entity.layer === 'memory') {
      if (typeof entity.body.summary === 'string') {
        this.#writeStatement('INSERT INTO memory_search (scope_id, entity_id, content) VALUES (?, ?, ?)')
          .run(JSON.stringify(this.#keys), entity.ref.entityId, entity.body.summary);
      }
      for (const { kind, term } of memoryTerms(entity.body)) {
        this.#run(`INSERT INTO memory_terms (${scopeColumns}, kind, term, entity_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          kind, term, entity.ref.entityId);
      }
      this.#incrementMemoryVersion();
    }
  }

  searchMemory(terms: string, limit: number) {
    const match = '"' + terms.replaceAll('"', '""') + '"';
    return this.#statement(`SELECT entity_id FROM memory_search
      WHERE scope_id = ? AND memory_search MATCH ? ORDER BY bm25(memory_search), entity_id LIMIT ?`)
      .all(JSON.stringify(this.#keys), match, limit)
      .flatMap((row) => {
        const found = this.entity(String(row.entity_id));
        return found ? [found] : [];
      });
  }

  memoryIndexVersion() {
    return Number(this.#one(`SELECT memory_version FROM scopes WHERE ${filter}`)?.memory_version ?? 0);
  }

  #incrementMemoryVersion() {
    this.#run(`UPDATE scopes SET memory_version = memory_version + 1 WHERE ${filter}`);
  }

  memorySlot(slot: string) {
    return this.#bodies<MemoryGovernanceEntry>(`SELECT body FROM memory_governance WHERE ${filter}
      AND slot = ? AND status <> 'superseded' ORDER BY entity_id`, slot);
  }

  saveGovernedMemory(entry: MemoryGovernanceEntry) {
    const id = entry.record.entityId;
    this.#run(`INSERT INTO memory_governance (${scopeColumns}, entity_id, slot, status, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (${scopeColumns}, entity_id) DO UPDATE SET status = excluded.status, body = excluded.body`,
    id, entry.slot, entry.status, JSON.stringify(entry));
    this.#writeStatement(`UPDATE entities SET body = json_set(body, '$.body.governance', json(?))
      WHERE ${filter} AND entity_id = ?`).run(JSON.stringify(entry), ...this.#keys, id);
    if (entry.status !== 'verified') {
      this.#writeStatement('DELETE FROM memory_search WHERE scope_id = ? AND entity_id = ?').run(JSON.stringify(this.#keys), id);
      this.#run(`DELETE FROM memory_terms WHERE ${filter} AND entity_id = ?`, id);
      this.#incrementMemoryVersion();
    }
  }

  characterUseBlocked(entityId: string) {
    return Boolean(this.#one(`SELECT 1 FROM character_use_blocks WHERE ${filter} AND entity_id = ?`, entityId));
  }

  characterUseBlocks() {
    return this.#rows(`SELECT entity_id FROM character_use_blocks WHERE ${filter} ORDER BY entity_id`).map((row) => String(row.entity_id));
  }

  blockCharacterUse(entityId: string) {
    return this.#run(`INSERT INTO character_use_blocks (${scopeColumns}, entity_id) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT DO NOTHING`, entityId).changes !== 0;
  }

  collectionStopped(source: CollectionIdentity) {
    return Boolean(this.#one(`SELECT 1 FROM collection_fences WHERE ${filter}
      AND source_id = ? AND category = ? AND sensitivity = ?`, source.sourceId, source.category, source.sensitivity));
  }

  collectionFences() {
    return this.#rows(`SELECT source_id, category, sensitivity FROM collection_fences WHERE ${filter}
      ORDER BY source_id, category, sensitivity`).map((row): CollectionIdentity => ({
      sourceId: String(row.source_id), category: row.category as CollectionIdentity['category'],
      sensitivity: row.sensitivity as CollectionIdentity['sensitivity'],
    }));
  }

  chatTurn(key: string) {
    return this.#oneBody<ChatTurn>(`SELECT body FROM chat_turns WHERE ${filter} AND request_key = ?`, key);
  }

  chatTurnForEntity(id: string) {
    return this.#oneBody<ChatTurn>(`SELECT body FROM chat_turns WHERE ${filter} AND entity_id = ?`, id);
  }

  profileVersion() {
    return Number(this.#one(`SELECT profile_version FROM scopes WHERE ${filter}`)?.profile_version ?? 0);
  }

  experiment() {
    return this.#oneBody<ExperimentRecord>(`SELECT body FROM experiment_manifests WHERE ${filter}`);
  }

  experimentBySourceKey(sourceKey: string) {
    const row = this.#statement('SELECT body FROM experiment_manifests WHERE owner_id = ? AND source_key = ?')
      .get(this.scope.ownerId, sourceKey);
    return row ? parse<ExperimentRecord>(row.body) : null;
  }

  hasScopeData() {
    return Boolean(this.runtime() || this.experiment()
      || this.#one(`SELECT 1 FROM task_records WHERE ${filter} LIMIT 1`)
      || this.#one(`SELECT 1 FROM replay_runs WHERE ${filter} LIMIT 1`)
      || this.#one(`SELECT 1 FROM chat_turns WHERE ${filter} LIMIT 1`));
  }

  saveExperiment(record: ExperimentRecord) {
    this.#verify(record.snapshot.scope);
    if (record.snapshot.sourceScope.env !== 'prod' || record.snapshot.sourceScope.ownerId !== this.scope.ownerId) {
      throw denied('Experiment source belongs to a different owner or environment');
    }
    this.#run(`INSERT INTO experiment_manifests (${scopeColumns}, experiment_id, source_scope, source_key, body)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, record.snapshot.experimentId, JSON.stringify(scopeValues(record.snapshot.sourceScope)),
    record.sourceKey, JSON.stringify(record));
    this.#writeStatement(`UPDATE scopes SET consent_version = ? WHERE ${filter}`)
      .run(record.sourceConsentVersion, ...this.#keys);
  }

  replayRun(id: string) {
    return this.#oneBody<ReplayRun>(`SELECT body FROM replay_runs WHERE ${filter} AND run_id = ?`, id);
  }

  saveReplayRun(run: ReplayRun) {
    this.#run(`INSERT INTO replay_runs (${scopeColumns}, run_id, body) VALUES (?, ?, ?, ?, ?, ?)`, run.result.runId, JSON.stringify(run));
  }

  promotions() {
    return this.#bodies<Promotion>(`SELECT body FROM experiment_promotions WHERE ${filter} ORDER BY rowid DESC`);
  }

  savePromotion(record: Promotion) {
    this.#verify(record.snapshot.sourceScope);
    this.#run(`INSERT INTO experiment_promotions (${scopeColumns}, experiment_id, approval_hash, promoted_at, body)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, record.snapshot.experimentId, record.approvalHash, record.promotedAt, JSON.stringify(record));
  }

  bumpProfileVersion(minimum = 0) {
    this.#writeStatement(`UPDATE scopes SET profile_version = MAX(profile_version + 1, ?) WHERE ${filter}`)
      .run(minimum, ...this.#keys);
  }

  saveProfileBody(id: string, body: JsonObject) {
    this.#writeStatement(`UPDATE entities SET body = json_set(body, '$.body', json(?))
      WHERE ${filter} AND entity_id = ? AND layer = 'profile_item'`).run(JSON.stringify(body), ...this.#keys, id);
  }

  saveChatTurn(turn: ChatTurn) {
    const id = turn.entityId || turn.turnId;
    this.#run(`INSERT INTO chat_turns (${scopeColumns}, request_key, entity_id, body) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (${scopeColumns}, request_key) DO UPDATE SET body = excluded.body`, turn.key, id, JSON.stringify(turn));
  }

  stopCollection(source: CollectionIdentity) {
    return this.#run(`INSERT INTO collection_fences (${scopeColumns}, source_id, category, sensitivity) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT DO NOTHING`, source.sourceId, source.category, source.sensitivity).changes !== 0;
  }

  bumpConsentVersion(expected: number) {
    if (this.#run(`UPDATE scopes SET consent_version = consent_version + 1 WHERE ${filter} AND consent_version = ?`, expected).changes !== 1) {
      throw conflict('Consent version changed');
    }
  }

  memoryCandidates(query: MemoryQuery, limit: number): readonly MemoryCandidate[] {
    type Hit = { textRank: number | null; metadataMatches: number };
    const hits = new Map<string, Hit>();
    const words = query.text.split(/\s+/u).filter(Boolean).slice(0, 8);
    const terms = words.filter((term) => [...term].length >= 3);
    const phrase = terms.map((term) => '"' + term.replaceAll('"', '""') + '"').join(' OR ');
    if (phrase) {
      const rows = this.#statement(`SELECT entity_id, bm25(memory_search) AS rank FROM memory_search
        WHERE scope_id = ? AND memory_search MATCH ? ORDER BY rank, entity_id LIMIT ?`).all(JSON.stringify(this.#keys), phrase, limit);
      for (const row of rows) hits.set(String(row.entity_id), { textRank: Number(row.rank), metadataMatches: 0 });
    }
    // Trigram FTS cannot match one- or two-character queries (e.g. “睡眠”).
    const short = words.filter((term) => [...term].length < 3);
    if (short.length) {
      const predicates = short.map(() => 'instr(lower(content), ?) > 0').join(' OR ');
      const rows = this.#statement(`SELECT entity_id FROM memory_search WHERE scope_id = ? AND (${predicates})
        ORDER BY rowid DESC LIMIT ?`).all(JSON.stringify(this.#keys), ...short, limit);
      for (const row of rows) {
        const id = String(row.entity_id);
        if (!hits.has(id)) hits.set(id, { textRank: 0, metadataMatches: 0 });
      }
    }
    const tags = query.tags ?? [];
    const entities = query.entities ?? [];
    const placeholder = (values: readonly string[]) => values.map(() => '?').join(',') || 'NULL';
    if (tags.length || entities.length) {
      const rows = this.#rows(`SELECT entity_id, COUNT(*) AS count FROM memory_terms WHERE ${filter}
        AND ((kind = 'tag' AND term IN (${placeholder(tags)})) OR (kind = 'entity' AND term IN (${placeholder(entities)})))
        GROUP BY entity_id ORDER BY count DESC, entity_id LIMIT ?`, ...tags, ...entities, limit);
      for (const row of rows) {
        const id = String(row.entity_id);
        hits.set(id, { textRank: hits.get(id)?.textRank ?? null, metadataMatches: Number(row.count) });
      }
    }
    const unevaluated = [...hits].filter(([, hit]) => hit.textRank === null).map(([id]) => id);
    if (phrase && unevaluated.length) {
      const rows = this.#statement(`SELECT entity_id, bm25(memory_search) AS rank FROM memory_search
        WHERE scope_id = ? AND memory_search MATCH ? AND entity_id IN (${placeholder(unevaluated)})`)
        .all(JSON.stringify(this.#keys), phrase, ...unevaluated);
      for (const row of rows) hits.get(String(row.entity_id))!.textRank = Number(row.rank);
    }
    return Array.from(hits).flatMap(([id, hit]) => {
      const entity = this.entity(id);
      return entity ? [{ entity, ...hit }] : [];
    });
  }

  descendants(entityId: string) {
    return this.#statement(`
      WITH RECURSIVE reachable(entity_id) AS (
        VALUES (?)
        UNION
        SELECT child_id FROM provenance_edges JOIN reachable ON parent_id = reachable.entity_id
        WHERE ${filter}
      )
      SELECT entity_id FROM reachable ORDER BY entity_id
    `).all(entityId, ...this.#keys).map((row) => String(row.entity_id));
  }

  tombstone(entityId: string) {
    return this.#oneBody<Tombstone>(`SELECT body FROM tombstones WHERE ${filter} AND entity_id = ?`, entityId);
  }

  tombstones() {
    return this.#bodies<Tombstone>(`SELECT body FROM tombstones WHERE ${filter} ORDER BY entity_id`);
  }

  removeEntities(tombstones: readonly Tombstone[]) {
    let profileChanged = false;
    for (const marker of tombstones) {
      const id = marker.ref.entityId;
      const layer = this.entity(id)?.layer;
      profileChanged ||= layer === 'profile_item' || layer === 'role_context';
      this.#run(`INSERT INTO tombstones (${scopeColumns}, entity_id, body) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (${scopeColumns}, entity_id) DO NOTHING`, id, JSON.stringify(marker));
      this.#writeStatement('DELETE FROM memory_search WHERE scope_id = ? AND entity_id = ?').run(JSON.stringify(this.#keys), id);
      this.#run(`UPDATE chat_turns SET body = json_set(body, '$.status', 'forgotten', '$.fingerprint', '', '$.lease', '', '$.expiresAt', 0)
        WHERE ${filter} AND entity_id = ?`, id);
      this.#run(`DELETE FROM entities WHERE ${filter} AND entity_id = ?`, id);
      if (layer === 'memory') this.#incrementMemoryVersion();
    }
    if (profileChanged) this.bumpProfileVersion();
  }

  rebuildMemoryIndex() {
    this.#writeStatement("INSERT INTO memory_search(memory_search) VALUES ('rebuild')").run();
  }

  sealHypothesis(id: string, value: DaoStreamFrames['shadow_psychology']['data']) {
    this.#verify(value.scope);
    this.#writeStatement(`UPDATE entities SET body = json_set(body, '$.body.hypothesis', json(?))
      WHERE ${filter} AND entity_id = ? AND layer = 'hypothesis' AND json_type(body, '$.body.hypothesis') IS NULL`,
    ).run(JSON.stringify(value), ...this.#keys, id);
  }

  async getProvenance(entityId: string) {
    return this.#bodies<ProvenanceRecord>(`SELECT body FROM provenance WHERE ${filter} AND entity_id = ? ORDER BY record_id`, entityId);
  }

  lineage() {
    return this.#bodies<ProvenanceRecord>(`SELECT body FROM provenance WHERE ${filter} ORDER BY record_id`);
  }

  async appendProvenance(record: ProvenanceRecord) {
    this.#verify(record.scope);
    const child = record.entity.entityId;
    if (this.entity(child)?.ref.kind !== record.entity.kind) throw conflict('The provenance entity is unavailable');
    const descendants = new Set(this.descendants(child));
    for (const upstream of record.upstream) {
      if (descendants.has(upstream.entityId) || this.entity(upstream.entityId)?.ref.kind !== upstream.kind) {
        throw conflict('Provenance requires available acyclic dependencies');
      }
    }
    this.#run(`INSERT INTO provenance (${scopeColumns}, record_id, entity_id, body) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      record.recordId, child, JSON.stringify(record));
    for (const parent of record.upstream) {
      this.#run(`INSERT INTO provenance_edges (${scopeColumns}, record_id, parent_id, child_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        record.recordId, parent.entityId, child);
    }
  }

  async getTask(taskId: string) {
    return this.#oneBody<TaskRecord>(`SELECT body FROM task_records WHERE ${filter} AND task_id = ?`, taskId);
  }

  async saveTask(task: TaskRecord) {
    this.#verify(task.contract.scope);
    if (task.status === 'COMPLETED') {
      const receipt = this.taskReceipt(task.contract.execution.idempotencyKey);
      const control = this.taskControl(task.contract.taskId);
      const ledger = await this.getAccountabilityEntries(task.contract.taskId);
      const reviews = ledger.filter((entry) => entry.reviewedBy === TASK_REVIEWER
        && entry.executedBy === receipt?.executedBy && entry.consentVersion === task.contract.consentVersion
        && entry.reviewedBy !== entry.executedBy && receipt && entry.evidenceRefs.includes(receipt.evidenceId));
      const accepted = reviews.find((entry) => entry.phase === 'accepted' && entry.acceptedBy === TASK_ACCEPTOR
        && entry.acceptedBy !== entry.executedBy && entry.acceptedBy !== entry.reviewedBy);
      if (!receipt || !control || !matchesReceipt(receipt, task.contract, control.requestHash)
        || !reviews.some((entry) => entry.phase === 'reviewed' && entry.sequence < (accepted?.sequence ?? 0))
        || task.evidenceRefs.length !== 1 || task.evidenceRefs[0] !== receipt.evidenceId
        || JSON.stringify(task.result) !== JSON.stringify(receipt.output)
        || await this.getConsentVersion() !== task.contract.consentVersion) {
        throw conflict('Task completion requires current independent acceptance evidence');
      }
    }
    this.#run(`INSERT INTO task_records (${scopeColumns}, task_id, body) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (${scopeColumns}, task_id) DO UPDATE SET body = excluded.body`,
    task.contract.taskId, JSON.stringify(task));
  }

  async getAccountabilityEntries(taskId: string) {
    return this.#bodies<AgentAccountabilityLedger>(`SELECT body FROM accountability WHERE ${filter} AND task_id = ? ORDER BY sequence`, taskId);
  }

  async appendAccountabilityEntry(entry: AgentAccountabilityLedger) {
    this.#verify(entry.scope);
    this.#run(`INSERT INTO accountability (${scopeColumns}, entry_id, task_id, sequence, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      entry.entryId, entry.taskId, entry.sequence, JSON.stringify(entry));
  }

  taskControl(taskId: string) {
    return this.#oneBody<TaskControl>(`SELECT body FROM task_controls WHERE ${filter} AND task_id = ?`, taskId);
  }

  taskControlsDue(now: number, limit: number) {
    return this.#bodies<TaskControl>(`SELECT body FROM task_controls WHERE ${filter} AND due_at <= ?
      ORDER BY due_at, task_id LIMIT ?`, now, limit);
  }

  taskRecords(after: string, limit: number, status?: TaskStatus, goalId?: string) {
    return this.#bodies<TaskRecord>(`SELECT task_records.body FROM task_records JOIN task_controls USING (${scopeColumns}, task_id)
      WHERE ${filter} AND task_id > ? AND (? IS NULL OR goal_id = ?)
        AND (? IS NULL OR json_extract(task_records.body, '$.status') = ?) ORDER BY task_id LIMIT ?`,
    after, goalId ?? null, goalId ?? null, status ?? null, status ?? null, limit);
  }

  ledgerPage(after: { taskId: string; sequence: number }, limit: number, taskId?: string, goalId?: string) {
    return this.#bodies<AgentAccountabilityLedger>(`SELECT accountability.body FROM accountability JOIN task_controls USING (${scopeColumns}, task_id)
      WHERE ${filter} AND (task_id, sequence) > (?, ?) AND (? IS NULL OR task_id = ?) AND (? IS NULL OR goal_id = ?)
      ORDER BY task_id, sequence LIMIT ?`, after.taskId, after.sequence, taskId ?? null, taskId ?? null, goalId ?? null, goalId ?? null, limit);
  }

  saveTaskControl(control: TaskControl) {
    this.#run(`INSERT INTO task_controls (${scopeColumns}, task_id, goal_id, due_at, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (${scopeColumns}, task_id) DO UPDATE SET due_at=excluded.due_at, body=excluded.body`,
    control.taskId, control.goalId, control.dueAt, JSON.stringify(control));
  }

  appendTaskTransition(task: TaskRecord, reason: string) {
    this.#verify(task.contract.scope);
    return Number(this.#run(`INSERT INTO task_transitions (${scopeColumns}, task_id, body, reason) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      task.contract.taskId, JSON.stringify(task), reason).lastInsertRowid);
  }

  taskTransition(sequence: number): TaskTransition | null {
    const row = this.#one(`SELECT body, reason FROM task_transitions WHERE ${filter} AND sequence = ?`, sequence);
    return row ? { sequence, task: parse<TaskRecord>(row.body), reason: String(row.reason) } : null;
  }

  taskReceipt(executionKey: string) {
    return this.#oneBody<TaskReceipt>(`SELECT body FROM sandbox_task_receipts WHERE ${filter} AND execution_key = ?`, executionKey);
  }

  insertTaskReceipt(receipt: TaskReceipt) {
    this.#run(`INSERT INTO sandbox_task_receipts (${scopeColumns}, execution_key, task_id, body) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      receipt.executionKey, receipt.taskId, JSON.stringify(receipt));
  }

  enqueue(notification: RuntimeNotification) {
    this.#run(`INSERT INTO outbox (${scopeColumns}, body) VALUES (?, ?, ?, ?, ?)`, JSON.stringify(notification));
  }

  outbox(after: number, limit: number) {
    return this.#rows(`SELECT id, body FROM outbox WHERE ${filter} AND id > ? ORDER BY id LIMIT ?`, after, limit)
      .map((row) => ({ id: Number(row.id), notification: parse<RuntimeNotification>(row.body) }));
  }

  hasOutbox(id: number) {
    return Boolean(this.#one(`SELECT id FROM outbox WHERE ${filter} AND id = ?`, id));
  }

  latestOutbox() {
    return Number(this.#one(`SELECT MAX(id) AS id FROM outbox WHERE ${filter}`)?.id ?? 0);
  }

  async getIdempotencyResult(operationId: DaoOperationId, resourcePath: string, key: string) {
    return this.#oneBody<IdempotencyResult>(`SELECT body FROM idempotency
      WHERE ${filter} AND operation_id = ? AND resource_path = ? AND idempotency_key = ?`, operationId, resourcePath, key);
  }

  async saveIdempotencyResult(operationId: DaoOperationId, resourcePath: string, key: string, result: IdempotencyResult) {
    this.#run(`INSERT INTO idempotency (${scopeColumns}, operation_id, resource_path, idempotency_key, body)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, operationId, resourcePath, key, JSON.stringify(result));
  }

  keepBackup(sha256: string, stateVersion: number, createdAt: string) {
    this.#run(`INSERT INTO backups (${scopeColumns}, sha256, state_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (${scopeColumns}, sha256) DO NOTHING`, sha256, stateVersion, createdAt);
  }

  trackMetrics() {
    return this.#bodies<TrackMetrics>(`SELECT body FROM track_metrics WHERE ${filter} ORDER BY track`);
  }

  setTrackMetrics(value: TrackMetrics) {
    this.#run(`INSERT INTO track_metrics (${scopeColumns}, track, body) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (${scopeColumns}, track) DO UPDATE SET body = excluded.body`, value.track, JSON.stringify(value));
  }

  getAppraisalJob(jobId: string) {
    return this.#oneBody<AppraisalJob>(`SELECT body FROM appraisal_jobs WHERE ${filter} AND job_id = ?`, jobId);
  }

  appraisalJobs() {
    return this.#bodies<AppraisalJob>(`SELECT body FROM appraisal_jobs WHERE ${filter} ORDER BY available_at, job_id`);
  }

  setAppraisalJob(value: AppraisalJob) {
    this.#run(`INSERT INTO appraisal_jobs (${scopeColumns}, job_id, status, available_at, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (${scopeColumns}, job_id) DO UPDATE SET body=excluded.body, status=excluded.status, available_at=excluded.available_at`,
      value.jobId, value.status, value.availableAt, JSON.stringify(value));
  }

  appraisalCircuit() {
    return this.#oneBody<CircuitState>(`SELECT body FROM appraisal_circuit WHERE ${filter}`) ?? { failures: 0, opensUntil: 0 };
  }

  setAppraisalCircuit(value: CircuitState) {
    this.#run(`INSERT INTO appraisal_circuit (${scopeColumns}, body) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (${scopeColumns}) DO UPDATE SET body=excluded.body`, JSON.stringify(value));
  }
}

export class SqliteDaoStore implements M1PersistencePort {
  readonly #directory: string;
  readonly #connections = new Map<DaoEnv, DatabaseSync>();
  #closed = false;

  constructor(directory: string) {
    const location = resolve(directory);
    mkdirSync(location, { recursive: true, mode: 0o700 });
    this.#directory = realpathSync(location);
  }

  #path(env: DaoEnv) {
    if (env !== 'prod' && env !== 'exp') throw new Error('Invalid SQLite environment');
    return join(this.#directory, `dao-${env}.sqlite`);
  }

  #connection(env: DaoEnv) {
    if (this.#closed) throw new Error('DAO persistence is closed');
    const existing = this.#connections.get(env);
    if (existing) return existing;
    const path = this.#path(env);
    const other = this.#path(env === 'prod' ? 'exp' : 'prod');
    if (existsSync(path) && existsSync(other)) {
      const left = statSync(path, { bigint: true });
      const right = statSync(other, { bigint: true });
      if (realpathSync(path) === realpathSync(other) || (left.ino !== 0n && left.ino === right.ino && left.dev === right.dev)) {
        throw new DaoError(503, 'UNAVAILABLE', 'Production and experiments require distinct SQLite files');
      }
    }
    const db = openDatabase(path);
    this.#connections.set(env, db);
    return db;
  }

  #access<T>(scope: DaoScope, write: boolean, operation: (tx: ScopedTransaction) => Promise<T> | T, experimentWrite = false): Promise<T> {
    return serial(this.#path(scope.env), async () => {
      const db = this.#connection(scope.env);
      db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
      const tx = new ScopedTransaction(db, { ...scope }, write);
      try {
        if (write) db.prepare(`INSERT INTO scopes (${scopeColumns}) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`)
          .run(...scopeValues(scope));
        if (write && scope.env === 'exp' && !experimentWrite && tx.experiment()) throw denied('Managed experiment snapshots are read-only');
        const result = await operation(tx);
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      } finally {
        tx.finish();
      }
    });
  }

  read<T>(scope: DaoScope, operation: (tx: M1ReadTransaction) => Promise<T> | T) {
    return this.#access(scope, false, operation);
  }

  write<T>(scope: DaoScope, operation: (tx: M1WriteTransaction) => Promise<T> | T) {
    return this.#access(scope, true, operation);
  }

  writeExperiment<T>(scope: DaoScope, operation: (tx: M1WriteTransaction) => Promise<T> | T) {
    if (scope.env !== 'exp') throw denied('Experiment storage is limited to the experiment database');
    return this.#access(scope, true, operation, true);
  }

  experimentForSource(scope: DaoScope, id: string) {
    const path = this.#path('exp');
    if (scope.env !== 'prod' || !existsSync(path)) return Promise.resolve(null);
    return serial(path, () => {
      const row = this.#connection('exp').prepare('SELECT body FROM experiment_manifests WHERE source_scope = ? AND experiment_id = ?')
        .get(JSON.stringify(scopeValues(scope)), id);
      return row ? parse<ExperimentRecord>(row.body) : null;
    });
  }

  health(env: DaoEnv) {
    return serial(this.#path(env), () => {
      const db = this.#connection(env);
      const journalMode = db.prepare('PRAGMA journal_mode').get()?.journal_mode;
      const foreignKeys = db.prepare('PRAGMA foreign_keys').get()?.foreign_keys;
      const busyTimeoutMs = Number(db.prepare('PRAGMA busy_timeout').get()?.timeout);
      const schemaVersion = Number(db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get()?.version);
      const fts5 = Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'memory_search'").get());
      if (journalMode !== 'wal' || foreignKeys !== 1 || schemaVersion !== SQLITE_SCHEMA_VERSION) {
        throw new DaoError(503, 'UNAVAILABLE', 'SQLite is not ready', undefined, true);
      }
      return { journalMode: 'wal' as const, foreignKeys: true as const, busyTimeoutMs, schemaVersion, fts5 };
    });
  }

  dueTaskScopes(env: DaoEnv, now: number, limit: number) {
    const path = this.#path(env);
    if (!existsSync(path)) return Promise.resolve([]);
    return serial(path, () => this.#connection(env).prepare(`
      SELECT ${scopeColumns} FROM task_controls WHERE due_at <= ?
      GROUP BY ${scopeColumns} ORDER BY MIN(due_at), ${scopeColumns} LIMIT ?
    `).all(now, limit).map((row): DaoScope => ({
      ownerId: String(row.owner_id), env, characterId: String(row.character_id), sessionId: String(row.session_id),
    })));
  }

  compactDeleted(env: DaoEnv) {
    return serial(this.#path(env), () => {
      const db = this.#connection(env);
      db.exec('PRAGMA incremental_vacuum; PRAGMA wal_checkpoint(TRUNCATE);');
    });
  }

  async close() {
    await Promise.all((['prod', 'exp'] as const).map((env) => serial(this.#path(env), () => {
      this.#connections.get(env)?.close();
      this.#connections.delete(env);
    })));
    this.#closed = true;
  }
}
