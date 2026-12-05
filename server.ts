import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import type {
  AiProviderPreference,
  ArabicPackDialect,
  AuditCheckResult,
  ClinicianRole,
  EncounterSignature,
  EncounterState,
  ScribeDialect,
  ScribeEngine,
  ScribeRecordingMode,
} from './src/types/clinical.ts';
import { getAvailableProviders, warmProviderCatalogs } from './server/aiProvider.ts';
import {
  analyzeClinicalEncounter,
  buildBilingualPatientPack,
  generateSyntheticEncounter,
  runFourPillarAudit,
} from './server/clinicalEngine.ts';
import {
  interactWithEgyptianArabic,
  synthesizeEgyptianArabicSpeech,
} from './server/egyptianAssistant.ts';
import {
  lookupOpenFdaDrug,
  searchIcd10Registry,
  searchPubMedEvidence,
} from './server/externalApis.ts';
import {
  inspectGoogleFormSchema,
  submitGoogleFormResponse,
} from './server/googleFormService.ts';
import {
  MAX_SCRIBE_AUDIO_BYTES,
  structureScribeTranscript,
  transcribeMedicalAudio,
} from './server/scribeService.ts';
import {
  appendAuditLog,
  computeIntegrityHash,
  getAuditLogs,
  getOrCreateSession,
  purgeSession,
  updateRetentionMinutes,
} from './server/sessionStore.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

function getSessionId(req: Request): string {
  const header = req.header('x-session-id');
  return getOrCreateSession(header).sessionId;
}

function getActorInfo(req: Request): { role: ClinicianRole; label: string } {
  const roleRaw = req.header('x-clinician-role');
  const role: ClinicianRole =
    roleRaw === 'attending' || roleRaw === 'resident' || roleRaw === 'privacy_officer'
      ? roleRaw
      : 'attending';
  const label = (req.header('x-clinician-name') || 'Clinician').slice(0, 80);
  return { role, label };
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  // System capabilities (non-secret status flags only)
  app.get('/api/capabilities', (req: Request, res: Response) => {
    const sessionId = getSessionId(req);
    const bucket = getOrCreateSession(sessionId);
    res.json({
      sessionId,
      retentionMinutes: bucket.retentionMinutes,
      providers: getAvailableProviders(),
    });
  });

  // Tab 1: Analyze & Structure Clinical Information
  app.post('/api/clinical/analyze', async (req: Request, res: Response) => {
    try {
      const sessionId = getSessionId(req);
      const actor = getActorInfo(req);
      const { intake, privacy, preferredProvider, clinicianOverrideSpecialty } = req.body || {};

      if (!intake || typeof intake !== 'object') {
        res.status(400).json({ error: 'Invalid intake payload.' });
        return;
      }

      const soapInput = intake.soapInput || {};
      const hasContent =
        Boolean(String(intake.chiefComplaint || '').trim()) ||
        Boolean(String(intake.rawNotes || '').trim()) ||
        Boolean(String(soapInput.subjective || '').trim()) ||
        Boolean(String(soapInput.objective || '').trim()) ||
        Boolean(String(soapInput.assessment || '').trim()) ||
        Boolean(String(soapInput.plan || '').trim()) ||
        Boolean(String(intake.clinicalObservations || '').trim()) ||
        Boolean(String(intake.labResultsText || '').trim()) ||
        Boolean(String(intake.medicationHistoryText || '').trim()) ||
        (Array.isArray(intake.attachments) && intake.attachments.length > 0);

      if (!hasContent) {
        res.status(400).json({
          error: 'Please enter clinical notes, chief complaint, or observations before analyzing.',
        });
        return;
      }

      const result = await analyzeClinicalEncounter({
        intake,
        privacy: privacy || {
          pdplConsentConfirmed: true,
          legalBasis: 'treatment_care',
          minimizePiiToExternalAi: true,
          retentionMinutes: 120,
          sessionCreatedAt: new Date().toISOString(),
        },
        preferredProvider,
        clinicianOverrideSpecialty,
      });

      appendAuditLog(sessionId, {
        actorRole: actor.role,
        actorLabel: actor.label,
        action: 'CLINICAL_ANALYZE',
        encounterRef: String(req.body?.encounterId || 'active'),
        detail: `Structured clinical notes using ${result.structured.aiProviderUsed}; detected specialty=${result.structured.specialty.primarySpecialtyEn}.`,
      });

      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Clinical analysis failed.';
      res.status(500).json({ error: msg });
    }
  });

  // Medical Scribe: Transcribe mic recording or uploaded audio via Groq Whisper Large v3 (in-memory only)
  const audioUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_SCRIBE_AUDIO_BYTES },
  });

  app.post('/api/scribe/transcribe', (req: Request, res: Response) => {
    audioUpload.single('audio')(req, res, async (uploadErr: unknown) => {
      if (uploadErr) {
        const msg =
          uploadErr instanceof multer.MulterError && uploadErr.code === 'LIMIT_FILE_SIZE'
            ? 'Audio file exceeds the 25 MB Groq Whisper Large v3 upload limit.'
            : uploadErr instanceof Error
              ? uploadErr.message
              : 'Audio upload failed.';
        res.status(400).json({ error: msg });
        return;
      }

      try {
        const sessionId = getSessionId(req);
        const actor = getActorInfo(req);
        const file = req.file;
        if (!file) {
          res.status(400).json({ error: 'No audio file was provided for transcription.' });
          return;
        }

        const modeRaw = String(req.body?.mode || 'ambient_dialogue');
        const mode: ScribeRecordingMode =
          modeRaw === 'dictation' ? 'dictation' : 'ambient_dialogue';

        const dialectRaw = String(req.body?.dialect || 'auto_eg_en');
        const dialect: ScribeDialect =
          dialectRaw === 'ar_eg' || dialectRaw === 'en' ? dialectRaw : 'auto_eg_en';

        const engineRaw = String(req.body?.engine || 'auto');
        const engine: ScribeEngine =
          engineRaw === 'gemini' || engineRaw === 'groq' ? engineRaw : 'auto';

        const result = await transcribeMedicalAudio({
          audioBuffer: file.buffer,
          originalName: file.originalname || 'encounter.webm',
          mimeType: file.mimetype || 'audio/webm',
          mode,
          dialect,
          engine,
        });

        appendAuditLog(sessionId, {
          actorRole: actor.role,
          actorLabel: actor.label,
          action: 'SCRIBE_TRANSCRIBE',
          encounterRef: String(req.body?.encounterId || 'active'),
          detail: `Transcribed audio via ${result.modelUsed} (mode=${mode}, dialect=${dialect}, lang=${result.detectedLanguage}). Audio buffer discarded.`,
        });

        res.json(result);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Audio transcription failed.';
        const status = /GROQ_API_KEY|GEMINI_API_KEY/i.test(msg) ? 503 : 500;
        res.status(status).json({ error: msg });
      }
    });
  });

  // Medical Scribe: Transform raw transcript into Standard SOAP + Medications + Red Flags + OpenFDA/ICD-10
  app.post('/api/scribe/structure', async (req: Request, res: Response) => {
    try {
      const sessionId = getSessionId(req);
      const actor = getActorInfo(req);
      const {
        encounterId,
        rawTranscript,
        mode,
        customCriteriaNotes,
        intake,
        privacy,
        preferredProvider,
        clinicianOverrideSpecialty,
      } = req.body || {};

      if (!rawTranscript || !String(rawTranscript).trim()) {
        res.status(400).json({ error: 'Raw transcript text is required.' });
        return;
      }
      if (!intake || typeof intake !== 'object') {
        res.status(400).json({ error: 'Invalid intake payload.' });
        return;
      }

      const scribeMode: ScribeRecordingMode =
        mode === 'dictation' ? 'dictation' : 'ambient_dialogue';

      const result = await structureScribeTranscript({
        rawTranscript: String(rawTranscript),
        mode: scribeMode,
        customCriteriaNotes: String(customCriteriaNotes || ''),
        intake,
        privacy: privacy || {
          pdplConsentConfirmed: true,
          legalBasis: 'treatment_care',
          minimizePiiToExternalAi: true,
          retentionMinutes: 120,
          sessionCreatedAt: new Date().toISOString(),
        },
        preferredProvider,
        clinicianOverrideSpecialty,
      });

      appendAuditLog(sessionId, {
        actorRole: actor.role,
        actorLabel: actor.label,
        action: 'SCRIBE_STRUCTURE',
        encounterRef: String(encounterId || 'active'),
        detail: `Transformed scribe transcript into Standard SOAP + Medications + Red Flags (${result.redFlags.length} red flags, specialty=${result.structured.specialty.primarySpecialtyEn}).`,
      });

      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Transcript structuring failed.';
      res.status(500).json({ error: msg });
    }
  });

  // Tab 2: Run 4-Pillar Clinical Audit
  app.post('/api/clinical/audit', async (req: Request, res: Response) => {
    try {
      const sessionId = getSessionId(req);
      const actor = getActorInfo(req);
      const { encounter, preferredProvider } = req.body || {};
      if (!encounter || typeof encounter !== 'object') {
        res.status(400).json({ error: 'Invalid encounter payload.' });
        return;
      }

      const audits = await runFourPillarAudit({ encounter, preferredProvider });

      appendAuditLog(sessionId, {
        actorRole: actor.role,
        actorLabel: actor.label,
        action: 'CLINICAL_AUDIT_RUN',
        encounterRef: String(encounter.encounterId || 'active'),
        detail: `Executed 4-pillar audit (${audits.map((a) => `${a.id}:${a.status}`).join(', ')}).`,
      });

      res.json({ audits });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Clinical audit failed.';
      res.status(500).json({ error: msg });
    }
  });

  // Medication Lookup (OpenFDA REST / MCP)
  app.post('/api/medications/lookup', async (req: Request, res: Response) => {
    try {
      const sessionId = getSessionId(req);
      const actor = getActorInfo(req);
      const brandOrTerm = String(req.body?.brandOrTerm || '').trim();
      const innCandidate = String(req.body?.innCandidate || '').trim();

      if (!brandOrTerm && !innCandidate) {
        res.status(400).json({ error: 'Medication term is required.' });
        return;
      }

      const result = await lookupOpenFdaDrug({ brandOrTerm, innCandidate });
      appendAuditLog(sessionId, {
        actorRole: actor.role,
        actorLabel: actor.label,
        action: 'OPENFDA_LOOKUP',
        encounterRef: String(req.body?.encounterId || 'active'),
        detail: `OpenFDA lookup returned ${result.candidates.length} candidate(s) via ${result.source}.`,
      });

      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OpenFDA lookup error.';
      res.status(500).json({ error: msg });
    }
  });

  // ICD-10 Search / Validation (NLM ClinicalTables)
  app.get('/api/coding/icd10', async (req: Request, res: Response) => {
    try {
      const term = String(req.query.terms || '').trim();
      const result = await searchIcd10Registry(term, 10);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ICD-10 registry lookup error.';
      res.status(500).json({ error: msg });
    }
  });

  // PubMed Live Search (NCBI E-utilities)
  app.post('/api/evidence/pubmed', async (req: Request, res: Response) => {
    try {
      const sessionId = getSessionId(req);
      const actor = getActorInfo(req);
      const query = String(req.body?.query || '').trim();
      const bundle = await searchPubMedEvidence(query);

      appendAuditLog(sessionId, {
        actorRole: actor.role,
        actorLabel: actor.label,
        action: 'PUBMED_SEARCH',
        encounterRef: String(req.body?.encounterId || 'active'),
        detail: `PubMed E-utilities search status=${bundle.status}, count=${bundle.citations.length}.`,
      });

      res.json(bundle);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'PubMed search error.';
      res.status(500).json({ error: msg });
    }
  });

  // Judge Gate & Clinician Signing Endpoint (Server-enforced safety checks)
  app.post('/api/encounters/sign', async (req: Request, res: Response) => {
    try {
      const sessionId = getSessionId(req);
      const actor = getActorInfo(req);
      const { encounter, preferredProvider } = req.body as {
        encounter?: EncounterState;
        preferredProvider?: AiProviderPreference;
      };

      if (!encounter || !encounter.structured) {
        res.status(400).json({ error: 'Structured clinical documentation is required before signing.' });
        return;
      }

      // RBAC check: only attending clinician may execute final legal/clinical signature
      if (actor.role !== 'attending') {
        res.status(403).json({
          error:
            'Role-based access control: Only an Attending Clinician may execute final clinical sign-off.',
        });
        return;
      }

      // Judge Gate: Identity Lock verification
      const nameIntake = encounter.intake.patientName.trim();
      const idIntake = encounter.intake.patientId.trim();
      const lock = encounter.identityLock;

      if (
        !lock?.locked ||
        !nameIntake ||
        !idIntake ||
        lock.confirmedName.trim() !== nameIntake ||
        lock.confirmedId.trim() !== idIntake
      ) {
        res.status(400).json({
          error:
            'Judge Gate blocked signing: Patient Name and Unique ID must be verified and locked.',
        });
        return;
      }

      // Verify all 4 principal audits are present and free of unresolved FAIL or un-overridden WARNING
      const audits: AuditCheckResult[] = encounter.audits || [];
      if (audits.length !== 4) {
        res.status(400).json({
          error: 'All four principal clinical audits must be executed before signing.',
        });
        return;
      }

      const blockingFail = audits.find((a) => a.status === 'FAIL');
      if (blockingFail) {
        res.status(400).json({
          error: `Signing blocked by unresolved FAIL audit: ${blockingFail.titleEn}`,
        });
        return;
      }

      const unacknowledgedWarning = audits.find(
        (a) => a.status === 'WARNING' && !a.override?.rationale?.trim()
      );
      if (unacknowledgedWarning) {
        res.status(400).json({
          error: `Signing blocked: ${unacknowledgedWarning.titleEn} has a WARNING requiring correction or explicit clinician override rationale.`,
        });
        return;
      }

      const summaryStatus = audits.some((a) => a.status === 'WARNING') ? 'WARNING' : 'PASS';
      const integrityHash = computeIntegrityHash({
        encounterId: encounter.encounterId,
        documentVersion: encounter.documentVersion,
        patientId: idIntake,
        soap: encounter.structured.soapSummary,
        meds: encounter.structured.medications.map((m) => ({
          entry: m.originalEntry,
          inn: m.innGenericName,
        })),
        icds: encounter.structured.icd10Suggestions.map((c) => ({
          code: c.code,
          status: c.diagnosisStatus,
        })),
      });

      const signature: EncounterSignature = {
        signed: true,
        clinicianName: encounter.intake.clinicianName.trim() || actor.label,
        clinicianRole: actor.role,
        timestamp: new Date().toISOString(),
        encounterId: encounter.encounterId,
        documentVersion: encounter.documentVersion,
        auditSummaryStatus: summaryStatus,
        integrityHash,
      };

      const signedEncounter: EncounterState = {
        ...encounter,
        signature,
      };

      const arabicDialectRaw = String(req.body?.arabicDialect || 'egyptian_colloquial');
      const arabicDialect: ArabicPackDialect =
        arabicDialectRaw === 'msa' ? 'msa' : 'egyptian_colloquial';

      const patientPack = await buildBilingualPatientPack({
        encounter: signedEncounter,
        isFinalSigned: true,
        arabicDialect,
        preferredProvider,
      });

      appendAuditLog(sessionId, {
        actorRole: actor.role,
        actorLabel: signature.clinicianName,
        action: 'ENCOUNTER_SIGNED',
        encounterRef: encounter.encounterId,
        detail: `Signed encounter v${encounter.documentVersion} (hash=${integrityHash}, auditStatus=${summaryStatus}).`,
      });

      res.json({ signature, patientPack });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Signing workflow failed.';
      res.status(500).json({ error: msg });
    }
  });

  // Draft preview generator (clearly watermarked draft_unverified before signing)
  app.post('/api/patient-pack/draft', async (req: Request, res: Response) => {
    try {
      const sessionId = getSessionId(req);
      const actor = getActorInfo(req);
      const { encounter, preferredProvider, arabicDialect: rawDialect } = req.body as {
        encounter?: EncounterState;
        preferredProvider?: AiProviderPreference;
        arabicDialect?: ArabicPackDialect;
      };

      if (!encounter || !encounter.structured) {
        res.status(400).json({ error: 'Analyze encounter before previewing patient pack.' });
        return;
      }

      const arabicDialect: ArabicPackDialect =
        rawDialect === 'msa' ? 'msa' : 'egyptian_colloquial';

      const patientPack = await buildBilingualPatientPack({
        encounter,
        isFinalSigned: false,
        arabicDialect,
        preferredProvider,
      });

      appendAuditLog(sessionId, {
        actorRole: actor.role,
        actorLabel: actor.label,
        action: 'PATIENT_PACK_DRAFT',
        encounterRef: encounter.encounterId,
        detail: `Generated unverified draft preview v${encounter.documentVersion} (${arabicDialect}).`,
      });

      res.json({ patientPack });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Draft preview generation failed.';
      res.status(500).json({ error: msg });
    }
  });

  // Interactive Egyptian Arabic Clinical Assistant (query + chart update commands)
  app.post('/api/clinical/egyptian-interact', async (req: Request, res: Response) => {
    try {
      const sessionId = getSessionId(req);
      const actor = getActorInfo(req);
      const { message, encounter, preferredProvider } = req.body as {
        message?: string;
        encounter?: EncounterState;
        preferredProvider?: AiProviderPreference;
      };

      const cleanMsg = String(message || '').trim();
      if (!cleanMsg) {
        res.status(400).json({ error: 'Please enter or dictate a message in Egyptian Arabic or English.' });
        return;
      }
      if (!encounter) {
        res.status(400).json({ error: 'Encounter context is required.' });
        return;
      }

      const result = await interactWithEgyptianArabic({
        message: cleanMsg,
        encounter,
        preferredProvider,
      });

      appendAuditLog(sessionId, {
        actorRole: actor.role,
        actorLabel: actor.label,
        action: result.didUpdateChart ? 'EGYPTIAN_COPILOT_UPDATE' : 'EGYPTIAN_COPILOT_QUERY',
        encounterRef: encounter.encounterId || 'active',
        detail: `Egyptian Arabic interaction completed (chartUpdated=${result.didUpdateChart}).`,
      });

      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Egyptian Arabic interaction failed.';
      res.status(500).json({ error: msg });
    }
  });

  // Egyptian Arabic Text-to-Speech (Gemini 3.8 Flash Lite TTS)
  app.post('/api/voice/tts', async (req: Request, res: Response) => {
    try {
      const sessionId = getSessionId(req);
      const actor = getActorInfo(req);
      const text = String(req.body?.text || '').trim();
      const styleHint = req.body?.styleHint ? String(req.body.styleHint) : undefined;
      const preferredProvider = req.body?.preferredProvider as AiProviderPreference | undefined;
      if (!text) {
        res.status(400).json({ error: 'Text is required for voice synthesis.' });
        return;
      }

      const audio = await synthesizeEgyptianArabicSpeech({
        text,
        styleHint,
        preferredProvider,
      });
      appendAuditLog(sessionId, {
        actorRole: actor.role,
        actorLabel: actor.label,
        action: 'EGYPTIAN_VOICE_TTS',
        encounterRef: String(req.body?.encounterId || 'active'),
        detail: `Generated Egyptian Arabic voice audio (${audio.fallbackBrowserSpeech ? 'browser_speech' : audio.mimeType}, chars=${text.length}).`,
      });

      res.json(audio);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Speech synthesis failed.';
      res.status(500).json({ error: msg });
    }
  });

  // Inspect public Google Form structure (live FB_PUBLIC_LOAD_DATA_ fields)
  app.post('/api/google-form/inspect', async (req: Request, res: Response) => {
    try {
      const formUrl = String(req.body?.formUrl || '').trim();
      if (!formUrl) {
        res.status(400).json({ error: 'Google Form URL is required.' });
        return;
      }
      const schema = await inspectGoogleFormSchema(formUrl);
      res.json(schema);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to inspect Google Form.';
      res.status(400).json({ error: msg });
    }
  });

  // Auto-submit final signed Patient Instruction Pack to Google Form (/formResponse)
  app.post('/api/google-form/submit', async (req: Request, res: Response) => {
    try {
      const sessionId = getSessionId(req);
      const actor = getActorInfo(req);
      const formUrl = String(req.body?.formUrl || '').trim();
      const fields = Array.isArray(req.body?.fields) ? req.body.fields : [];
      const patientEmail = String(req.body?.patientEmail || '').trim();
      const emailEntryKey = String(req.body?.emailEntryKey || '').trim();
      const encounterId = String(req.body?.encounterId || 'active');

      if (!formUrl || fields.length === 0) {
        res.status(400).json({ error: 'Form URL and mapped fields are required.' });
        return;
      }

      const result = await submitGoogleFormResponse({
        formUrl,
        fields,
        patientEmail,
        emailEntryKey,
      });

      appendAuditLog(sessionId, {
        actorRole: actor.role,
        actorLabel: actor.label,
        action: result.submitted ? 'GOOGLE_FORM_AUTO_SUBMITTED' : 'GOOGLE_FORM_SUBMIT_FAILED',
        encounterRef: encounterId,
        detail: result.submitted
          ? `Submitted ${result.fieldsSubmitted} fields to Google Form (email provided: ${patientEmail ? 'yes' : 'no'}).`
          : `Google Form submission returned status ${result.statusCode}.`,
      });

      if (!result.submitted) {
        res.status(400).json({ ...result, error: result.errorMessage || 'Submission failed.' });
        return;
      }

      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Form submission failed.';
      res.status(500).json({ error: msg });
    }
  });

  // On-demand Synthetic Demo Encounter Generator (never preloaded on startup)
  app.post('/api/demo/synthetic', async (req: Request, res: Response) => {
    try {
      const sessionId = getSessionId(req);
      const actor = getActorInfo(req);
      const preferredProvider = req.body?.preferredProvider;
      const dialect = req.body?.dialect === 'mixed' ? 'mixed' : 'egyptian_ar';
      const intake = await generateSyntheticEncounter(preferredProvider, dialect);

      appendAuditLog(sessionId, {
        actorRole: actor.role,
        actorLabel: actor.label,
        action: 'SYNTHETIC_DEMO_GENERATED',
        encounterRef: 'synthetic_demo',
        detail: `Generated non-real synthetic encounter (${dialect}) for evaluation.`,
      });

      res.json({ intake });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Synthetic demo generation failed.';
      res.status(500).json({ error: msg });
    }
  });

  // Privacy & PDPL Audit Logs / Retention Controls
  app.get('/api/privacy/audit-logs', (req: Request, res: Response) => {
    const sessionId = getSessionId(req);
    res.json({ logs: getAuditLogs(sessionId) });
  });

  app.post('/api/privacy/log-event', (req: Request, res: Response) => {
    const sessionId = getSessionId(req);
    const actor = getActorInfo(req);
    const action = String(req.body?.action || 'PRIVACY_EVENT').slice(0, 64);
    const encounterRef = String(req.body?.encounterRef || 'active').slice(0, 64);
    const detail = String(req.body?.detail || '').slice(0, 280);
    const entry = appendAuditLog(sessionId, {
      actorRole: actor.role,
      actorLabel: actor.label,
      action,
      encounterRef,
      detail,
    });
    res.json({ entry });
  });

  app.post('/api/privacy/retention', (req: Request, res: Response) => {
    const sessionId = getSessionId(req);
    const actor = getActorInfo(req);
    const minutes = Number(req.body?.retentionMinutes || 120);
    updateRetentionMinutes(sessionId, minutes);
    appendAuditLog(sessionId, {
      actorRole: actor.role,
      actorLabel: actor.label,
      action: 'RETENTION_POLICY_UPDATED',
      encounterRef: 'session',
      detail: `Session retention policy updated to ${minutes} minutes.`,
    });
    res.json({ retentionMinutes: minutes });
  });

  app.post('/api/privacy/purge', (req: Request, res: Response) => {
    const sessionId = getSessionId(req);
    purgeSession(sessionId);
    const fresh = getOrCreateSession();
    res.json({ purged: true, newSessionId: fresh.sessionId });
  });

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Production build not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sanad Clinical server running on http://0.0.0.0:${PORT}`);
    warmProviderCatalogs();
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
