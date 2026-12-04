import type {
  AiProviderPreference,
  ArabicPackDialect,
  AuditCheckResult,
  AuditLogEntry,
  ClinicalIntakeData,
  ClinicianRole,
  EncounterSignature,
  EncounterState,
  OpenFdaCandidate,
  PatientInstructionPack,
  PrivacyPolicyState,
  PubMedEvidenceBundle,
  ScribeDialect,
  ScribeEngine,
  ScribeRecordingMode,
  ScribeTranscriptSegment,
  StructuredClinicalRecord,
} from '../types/clinical.ts';

let memorySessionId = '';

export function getMemorySessionId(): string {
  return memorySessionId;
}

async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST';
    body?: unknown;
    role: ClinicianRole;
    clinicianName: string;
  }
): Promise<T> {
  const resp = await fetch(path, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(memorySessionId ? { 'x-session-id': memorySessionId } : {}),
      'x-clinician-role': options.role,
      'x-clinician-name': options.clinicianName || 'Clinician',
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const payload = (await resp.json().catch(() => ({}))) as T & { error?: string; sessionId?: string };
  if (payload && typeof payload === 'object' && 'sessionId' in payload && typeof payload.sessionId === 'string') {
    memorySessionId = payload.sessionId;
  }

  if (!resp.ok) {
    throw new Error(payload.error || `Request failed (${resp.status})`);
  }

  return payload;
}

export async function fetchCapabilities(role: ClinicianRole, clinicianName: string) {
  return apiRequest<{
    sessionId: string;
    retentionMinutes: number;
    providers: {
      geminiConfigured: boolean;
      geminiTranscribeConfigured: boolean;
      geminiTtsConfigured: boolean;
      openaiConfigured: boolean;
      openFdaMcpConfigured: boolean;
      groqConfigured: boolean;
    };
  }>('/api/capabilities', { role, clinicianName });
}

export async function analyzeClinicalIntakeApi(params: {
  encounterId: string;
  intake: ClinicalIntakeData;
  privacy: PrivacyPolicyState;
  preferredProvider?: AiProviderPreference;
  clinicianOverrideSpecialty?: string;
  role: ClinicianRole;
  clinicianName: string;
}) {
  return apiRequest<{
    structured: StructuredClinicalRecord;
    pubmed: PubMedEvidenceBundle;
  }>('/api/clinical/analyze', {
    method: 'POST',
    body: {
      encounterId: params.encounterId,
      intake: params.intake,
      privacy: params.privacy,
      preferredProvider: params.preferredProvider,
      clinicianOverrideSpecialty: params.clinicianOverrideSpecialty,
    },
    role: params.role,
    clinicianName: params.clinicianName,
  });
}

export async function runClinicalAuditApi(params: {
  encounter: EncounterState;
  preferredProvider?: AiProviderPreference;
  role: ClinicianRole;
  clinicianName: string;
}) {
  return apiRequest<{ audits: AuditCheckResult[] }>('/api/clinical/audit', {
    method: 'POST',
    body: {
      encounter: params.encounter,
      preferredProvider: params.preferredProvider,
    },
    role: params.role,
    clinicianName: params.clinicianName,
  });
}

export async function lookupOpenFdaApi(params: {
  brandOrTerm: string;
  innCandidate?: string;
  encounterId: string;
  role: ClinicianRole;
  clinicianName: string;
}) {
  return apiRequest<{
    candidates: OpenFdaCandidate[];
    source: string;
    queryUrl: string;
    retrievalDate: string;
    serviceError?: string;
  }>('/api/medications/lookup', {
    method: 'POST',
    body: {
      brandOrTerm: params.brandOrTerm,
      innCandidate: params.innCandidate,
      encounterId: params.encounterId,
    },
    role: params.role,
    clinicianName: params.clinicianName,
  });
}

export async function searchIcd10Api(params: {
  terms: string;
  role: ClinicianRole;
  clinicianName: string;
}) {
  const qs = new URLSearchParams({ terms: params.terms });
  return apiRequest<{
    matches: Array<{ code: string; description: string }>;
    source: string;
    codingSystemVersion: string;
    serviceError?: string;
  }>(`/api/coding/icd10?${qs.toString()}`, {
    role: params.role,
    clinicianName: params.clinicianName,
  });
}

export async function searchPubMedApi(params: {
  query: string;
  encounterId: string;
  role: ClinicianRole;
  clinicianName: string;
}) {
  return apiRequest<PubMedEvidenceBundle>('/api/evidence/pubmed', {
    method: 'POST',
    body: { query: params.query, encounterId: params.encounterId },
    role: params.role,
    clinicianName: params.clinicianName,
  });
}

export async function signEncounterApi(params: {
  encounter: EncounterState;
  arabicDialect?: ArabicPackDialect;
  preferredProvider?: AiProviderPreference;
  role: ClinicianRole;
  clinicianName: string;
}) {
  return apiRequest<{
    signature: EncounterSignature;
    patientPack: PatientInstructionPack;
  }>('/api/encounters/sign', {
    method: 'POST',
    body: {
      encounter: params.encounter,
      arabicDialect: params.arabicDialect,
      preferredProvider: params.preferredProvider,
    },
    role: params.role,
    clinicianName: params.clinicianName,
  });
}

export async function previewDraftPatientPackApi(params: {
  encounter: EncounterState;
  arabicDialect?: ArabicPackDialect;
  preferredProvider?: AiProviderPreference;
  role: ClinicianRole;
  clinicianName: string;
}) {
  return apiRequest<{ patientPack: PatientInstructionPack }>('/api/patient-pack/draft', {
    method: 'POST',
    body: {
      encounter: params.encounter,
      arabicDialect: params.arabicDialect,
      preferredProvider: params.preferredProvider,
    },
    role: params.role,
    clinicianName: params.clinicianName,
  });
}

export async function generateSyntheticDemoApi(params: {
  preferredProvider?: AiProviderPreference;
  dialect?: 'egyptian_ar' | 'mixed';
  role: ClinicianRole;
  clinicianName: string;
}) {
  return apiRequest<{ intake: ClinicalIntakeData }>('/api/demo/synthetic', {
    method: 'POST',
    body: {
      preferredProvider: params.preferredProvider,
      dialect: params.dialect,
    },
    role: params.role,
    clinicianName: params.clinicianName,
  });
}

export async function fetchAuditLogsApi(role: ClinicianRole, clinicianName: string) {
  return apiRequest<{ logs: AuditLogEntry[] }>('/api/privacy/audit-logs', {
    role,
    clinicianName,
  });
}

export async function logPrivacyEventApi(params: {
  action: string;
  encounterRef: string;
  detail: string;
  role: ClinicianRole;
  clinicianName: string;
}) {
  return apiRequest('/api/privacy/log-event', {
    method: 'POST',
    body: {
      action: params.action,
      encounterRef: params.encounterRef,
      detail: params.detail,
    },
    role: params.role,
    clinicianName: params.clinicianName,
  });
}

export async function updateRetentionApi(params: {
  retentionMinutes: number;
  role: ClinicianRole;
  clinicianName: string;
}) {
  return apiRequest<{ retentionMinutes: number }>('/api/privacy/retention', {
    method: 'POST',
    body: { retentionMinutes: params.retentionMinutes },
    role: params.role,
    clinicianName: params.clinicianName,
  });
}

export async function purgeSessionApi(role: ClinicianRole, clinicianName: string) {
  const res = await apiRequest<{ purged: boolean; newSessionId: string }>('/api/privacy/purge', {
    method: 'POST',
    role,
    clinicianName,
  });
  memorySessionId = res.newSessionId;
  return res;
}

export async function inspectGoogleFormApi(params: {
  formUrl: string;
  role: ClinicianRole;
  clinicianName: string;
}) {
  return apiRequest<{
    formTitle: string;
    viewformUrl: string;
    formResponseUrl: string;
    fields: Array<{
      entryKey: string;
      title: string;
      type: 'short_text' | 'paragraph' | 'other';
      required: boolean;
    }>;
    detectedEmailEntryKey: string;
    collectsEmailAddress: boolean;
  }>('/api/google-form/inspect', {
    method: 'POST',
    body: { formUrl: params.formUrl },
    role: params.role,
    clinicianName: params.clinicianName,
  });
}

export async function submitGoogleFormApi(params: {
  formUrl: string;
  fields: Array<{ key: string; value: string }>;
  patientEmail?: string;
  emailEntryKey?: string;
  encounterId: string;
  role: ClinicianRole;
  clinicianName: string;
}) {
  return apiRequest<{
    submitted: boolean;
    statusCode: number;
    formResponseUrl: string;
    submittedAt: string;
    fieldsSubmitted: number;
    usedEmailEntryKey?: string;
    emailFieldStatus?: 'submitted_dedicated' | 'not_on_form' | 'not_provided';
    errorMessage?: string;
  }>('/api/google-form/submit', {
    method: 'POST',
    body: {
      formUrl: params.formUrl,
      fields: params.fields,
      patientEmail: params.patientEmail,
      emailEntryKey: params.emailEntryKey,
      encounterId: params.encounterId,
    },
    role: params.role,
    clinicianName: params.clinicianName,
  });
}

export async function transcribeScribeAudioApi(params: {
  audioBlob: Blob;
  filename: string;
  mode: ScribeRecordingMode;
  dialect?: ScribeDialect;
  engine?: ScribeEngine;
  encounterId: string;
  role: ClinicianRole;
  clinicianName: string;
}) {
  const formData = new FormData();
  formData.append('audio', params.audioBlob, params.filename);
  formData.append('mode', params.mode);
  if (params.dialect) formData.append('dialect', params.dialect);
  if (params.engine) formData.append('engine', params.engine);
  formData.append('encounterId', params.encounterId);

  const resp = await fetch('/api/scribe/transcribe', {
    method: 'POST',
    headers: {
      ...(memorySessionId ? { 'x-session-id': memorySessionId } : {}),
      'x-clinician-role': params.role,
      'x-clinician-name': params.clinicianName || 'Clinician',
    },
    body: formData,
  });

  const payload = (await resp.json().catch(() => ({}))) as {
    rawTranscript: string;
    detectedLanguage: string;
    durationSeconds: number;
    segments: ScribeTranscriptSegment[];
    modelUsed: string;
    transcribedAt: string;
    error?: string;
  };

  if (!resp.ok) {
    throw new Error(payload.error || `Transcription failed (${resp.status})`);
  }
  return payload;
}

export async function structureScribeTranscriptApi(params: {
  encounterId: string;
  rawTranscript: string;
  mode: ScribeRecordingMode;
  customCriteriaNotes?: string;
  intake: ClinicalIntakeData;
  privacy: PrivacyPolicyState;
  preferredProvider?: AiProviderPreference;
  clinicianOverrideSpecialty?: string;
  role: ClinicianRole;
  clinicianName: string;
}) {
  return apiRequest<{
    chiefComplaint: string;
    subjective: string;
    objective: string;
    assessment: string;
    plan: string;
    vitalsText: string;
    clinicalObservations: string;
    labResultsText: string;
    medicationHistoryText: string;
    allergiesText: string;
    redFlags: string[];
    formattedSoapNote: string;
    structured: StructuredClinicalRecord;
    pubmed: PubMedEvidenceBundle;
  }>('/api/scribe/structure', {
    method: 'POST',
    body: {
      encounterId: params.encounterId,
      rawTranscript: params.rawTranscript,
      mode: params.mode,
      customCriteriaNotes: params.customCriteriaNotes,
      intake: params.intake,
      privacy: params.privacy,
      preferredProvider: params.preferredProvider,
      clinicianOverrideSpecialty: params.clinicianOverrideSpecialty,
    },
    role: params.role,
    clinicianName: params.clinicianName,
  });
}

export async function interactEgyptianArabicApi(params: {
  message: string;
  encounter: EncounterState;
  preferredProvider?: AiProviderPreference;
  role: ClinicianRole;
  clinicianName: string;
}) {
  return apiRequest<{
    replyAr: string;
    replyEn: string;
    didUpdateChart: boolean;
    updateSummaryAr: string;
    updateSummaryEn: string;
    intakePatch: {
      patientName?: string;
      patientId?: string;
      patientEmail?: string;
      ageOrDob?: string;
      sex?: string;
      encounterDate?: string;
      clinicianName?: string;
      chiefComplaint?: string;
      vitalsText?: string;
      allergiesText?: string;
      medicationHistoryText?: string;
      labResultsText?: string;
      clinicalObservations?: string;
      appendRawNote?: string;
    };
  }>('/api/clinical/egyptian-interact', {
    method: 'POST',
    body: {
      message: params.message,
      encounter: params.encounter,
      preferredProvider: params.preferredProvider,
    },
    role: params.role,
    clinicianName: params.clinicianName,
  });
}

export async function synthesizeVoiceTtsApi(params: {
  text: string;
  styleHint?: string;
  preferredProvider?: AiProviderPreference;
  encounterId: string;
  role: ClinicianRole;
  clinicianName: string;
}) {
  return apiRequest<{
    audioBase64: string;
    mimeType: string;
    fallbackBrowserSpeech?: boolean;
  }>('/api/voice/tts', {
    method: 'POST',
    body: {
      text: params.text,
      styleHint: params.styleHint,
      preferredProvider: params.preferredProvider,
      encounterId: params.encounterId,
    },
    role: params.role,
    clinicianName: params.clinicianName,
  });
}

