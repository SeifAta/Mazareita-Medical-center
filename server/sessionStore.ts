import crypto from 'node:crypto';
import type { AuditLogEntry, ClinicianRole, EncounterState } from '../src/types/clinical.ts';

interface SessionBucket {
  sessionId: string;
  createdAt: number;
  retentionMinutes: number;
  encounter: EncounterState | null;
  auditLogs: AuditLogEntry[];
}

const sessions = new Map<string, SessionBucket>();

export function getOrCreateSession(sessionId?: string): SessionBucket {
  const cleanId =
    typeof sessionId === 'string' && /^[a-zA-Z0-9_-]{12,64}$/.test(sessionId)
      ? sessionId
      : crypto.randomUUID().replace(/-/g, '');

  const existing = sessions.get(cleanId);
  if (existing) {
    const maxAgeMs = existing.retentionMinutes * 60 * 1000;
    if (Date.now() - existing.createdAt > maxAgeMs) {
      sessions.delete(cleanId);
    } else {
      return existing;
    }
  }

  const bucket: SessionBucket = {
    sessionId: cleanId,
    createdAt: Date.now(),
    retentionMinutes: 120,
    encounter: null,
    auditLogs: [],
  };
  sessions.set(cleanId, bucket);
  return bucket;
}

export function appendAuditLog(
  sessionId: string,
  params: {
    actorRole: ClinicianRole;
    actorLabel: string;
    action: string;
    encounterRef: string;
    detail: string;
  }
): AuditLogEntry {
  const bucket = getOrCreateSession(sessionId);
  // Enforce zero PII in operational logs: strip potential patient name/ID patterns if accidentally passed
  const sanitizedDetail = params.detail
    .replace(/\b(MRN|ID|Patient)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .slice(0, 320);

  const entry: AuditLogEntry = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    actorRole: params.actorRole,
    actorLabel: params.actorLabel.slice(0, 80) || 'Clinician',
    action: params.action,
    encounterRef: params.encounterRef,
    detail: sanitizedDetail,
  };
  bucket.auditLogs.unshift(entry);
  if (bucket.auditLogs.length > 200) {
    bucket.auditLogs.length = 200;
  }
  return entry;
}

export function getAuditLogs(sessionId: string): AuditLogEntry[] {
  const bucket = getOrCreateSession(sessionId);
  return bucket.auditLogs;
}

export function updateRetentionMinutes(sessionId: string, minutes: number): void {
  const bucket = getOrCreateSession(sessionId);
  const clamped = Math.min(Math.max(Math.round(minutes), 15), 1440);
  bucket.retentionMinutes = clamped;
}

export function purgeSession(sessionId: string): void {
  sessions.delete(sessionId);
}

export function computeIntegrityHash(payload: unknown): string {
  const canonical = JSON.stringify(payload);
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 16).toUpperCase();
}
