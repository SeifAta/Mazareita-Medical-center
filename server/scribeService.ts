import type {
  ClinicalIntakeData,
  PrivacyPolicyState,
  PubMedEvidenceBundle,
  ScribeRecordingMode,
  ScribeTranscriptSegment,
  StructuredClinicalRecord,
} from '../src/types/clinical.ts';
import { generateStructuredJson, Type } from './aiProvider.ts';
import { analyzeClinicalEncounter } from './clinicalEngine.ts';

export const MAX_SCRIBE_AUDIO_BYTES = 25 * 1024 * 1024; // 25 MB Groq Whisper v3 limit

const ALLOWED_AUDIO_EXTENSIONS = new Set([
  'webm',
  'wav',
  'mp3',
  'mpga',
  'mpeg',
  'm4a',
  'mp4',
  'ogg',
  'oga',
  'flac',
]);

export interface GroqTranscriptionResult {
  rawTranscript: string;
  detectedLanguage: string;
  durationSeconds: number;
  segments: ScribeTranscriptSegment[];
  modelUsed: string;
  transcribedAt: string;
}

export interface ScribeStructuredTransformation {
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
}

interface RawScribeTransformPayload {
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
}

const SCRIBE_TRANSFORM_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    chiefComplaint: { type: Type.STRING },
    subjective: { type: Type.STRING },
    objective: { type: Type.STRING },
    assessment: { type: Type.STRING },
    plan: { type: Type.STRING },
    vitalsText: { type: Type.STRING },
    clinicalObservations: { type: Type.STRING },
    labResultsText: { type: Type.STRING },
    medicationHistoryText: { type: Type.STRING },
    allergiesText: { type: Type.STRING },
    redFlags: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: [
    'chiefComplaint',
    'subjective',
    'objective',
    'assessment',
    'plan',
    'vitalsText',
    'clinicalObservations',
    'labResultsText',
    'medicationHistoryText',
    'allergiesText',
    'redFlags',
  ],
};

function sanitizeAudioFilename(originalName: string, mimeType: string): string {
  const cleanBase = (originalName || 'encounter')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 64);
  const extMatch = cleanBase.toLowerCase().match(/\.([a-z0-9]+)$/);
  if (extMatch && ALLOWED_AUDIO_EXTENSIONS.has(extMatch[1])) {
    return cleanBase;
  }

  const lowerMime = (mimeType || '').toLowerCase();
  if (lowerMime.includes('wav')) return `${cleanBase}.wav`;
  if (lowerMime.includes('mpeg') || lowerMime.includes('mp3')) return `${cleanBase}.mp3`;
  if (lowerMime.includes('mp4') || lowerMime.includes('m4a')) return `${cleanBase}.m4a`;
  if (lowerMime.includes('ogg')) return `${cleanBase}.ogg`;
  if (lowerMime.includes('flac')) return `${cleanBase}.flac`;
  return `${cleanBase}.webm`;
}

export function validateAudioUpload(mimeType: string, originalName: string, sizeBytes: number): void {
  if (!sizeBytes || sizeBytes <= 0) {
    throw new Error('Recorded or uploaded audio is empty.');
  }
  if (sizeBytes > MAX_SCRIBE_AUDIO_BYTES) {
    throw new Error('Audio exceeds the 25 MB Groq Whisper Large v3 upload limit.');
  }

  const lowerMime = (mimeType || '').toLowerCase().split(';')[0].trim();
  const extMatch = (originalName || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : '';

  const mimeOk =
    lowerMime.startsWith('audio/') ||
    lowerMime === 'video/webm' ||
    lowerMime === 'video/mp4' ||
    lowerMime === 'application/ogg' ||
    lowerMime === 'application/octet-stream';

  if (!mimeOk && !ALLOWED_AUDIO_EXTENSIONS.has(ext)) {
    throw new Error(
      'Unsupported audio format. Please record via microphone or upload WEBM, WAV, MP3, M4A, MP4, OGG, or FLAC.'
    );
  }
}

export async function transcribeAudioWithGroq(params: {
  audioBuffer: Buffer;
  originalName: string;
  mimeType: string;
  mode: ScribeRecordingMode;
}): Promise<GroqTranscriptionResult> {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GROQ_API_KEY is not configured in Settings > Secrets. Add your Groq API key to enable Whisper Large v3 medical transcription.'
    );
  }

  validateAudioUpload(params.mimeType, params.originalName, params.audioBuffer.length);

  const model = process.env.GROQ_WHISPER_MODEL?.trim() || 'whisper-large-v3';
  const filename = sanitizeAudioFilename(params.originalName, params.mimeType);
  const cleanMime = (params.mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';

  // Concise bilingual clinical prompt (zero PII) to sharpen medical spelling in Arabic/English/mixed audio
  const promptHint =
    params.mode === 'ambient_dialogue'
      ? 'Clinical doctor-patient consultation in Arabic, English, or mixed medical terminology: SOAP note, symptoms, medications, mg, bid, tid, hypertension, diabetes, نبض, ضغط الدم, حساسية, جرعة.'
      : 'Physician clinical dictation in Arabic, English, or mixed medical terminology: Subjective, Objective, Assessment, Plan, vital signs, medications, mg, allergies, red flags, المتابعة, الجرعة.';

  const form = new FormData();
  const blob = new Blob([new Uint8Array(params.audioBuffer)], { type: cleanMime });
  form.append('file', blob, filename);
  form.append('model', model);
  form.append('response_format', 'verbose_json');
  form.append('temperature', '0');
  form.append('prompt', promptHint);
  // Intentionally omit `language` so Groq Whisper Large v3 auto-detects Arabic, English, or mixed speech

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90000);
  try {
    const resp = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: form,
      signal: controller.signal,
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      let parsedMsg = '';
      try {
        const errJson = JSON.parse(errText) as { error?: { message?: string } };
        parsedMsg = errJson.error?.message || '';
      } catch {
        parsedMsg = '';
      }
      throw new Error(
        parsedMsg
          ? `Groq Whisper Large v3 error (${resp.status}): ${parsedMsg}`
          : `Groq Whisper Large v3 transcription failed with HTTP ${resp.status}.`
      );
    }

    const payload = (await resp.json()) as {
      text?: string;
      language?: string;
      duration?: number;
      segments?: Array<{
        id?: number;
        start?: number;
        end?: number;
        text?: string;
      }>;
    };

    const rawTranscript = (payload.text || '').trim();
    if (!rawTranscript) {
      throw new Error(
        'No clear speech was detected in the recording. Check your microphone input and try again.'
      );
    }

    const segments: ScribeTranscriptSegment[] = Array.isArray(payload.segments)
      ? payload.segments
          .map((seg, idx) => ({
            id: typeof seg.id === 'number' ? seg.id : idx,
            startSeconds: typeof seg.start === 'number' ? Number(seg.start.toFixed(1)) : 0,
            endSeconds: typeof seg.end === 'number' ? Number(seg.end.toFixed(1)) : 0,
            text: (seg.text || '').trim(),
          }))
          .filter((seg) => seg.text.length > 0)
      : [];

    const lastEnd = segments.length > 0 ? segments[segments.length - 1].endSeconds : 0;
    const durationSeconds =
      typeof payload.duration === 'number' && payload.duration > 0
        ? Number(payload.duration.toFixed(1))
        : lastEnd;

    return {
      rawTranscript,
      detectedLanguage: (payload.language || 'auto').trim(),
      durationSeconds,
      segments,
      modelUsed: model,
      transcribedAt: new Date().toISOString(),
    };
  } finally {
    clearTimeout(timer);
  }
}

export const DEFAULT_SCRIBE_CRITERIA_RUBRIC = `Standard SOAP with Medications & Red Flags:
1. S (Subjective): Chief complaint, History of Present Illness (onset, duration, severity, triggers, pertinent positives/negatives), relevant PMH, surgical/family/social history, and allergies mentioned. Distinguish patient-reported symptoms from clinician questions when transcribing ambient dialogue.
2. O (Objective): Vital signs, physical exam findings, and lab/imaging results ONLY if explicitly spoken in the transcript. Never invent unperformed exam findings; mark absent exam/vitals as optional/not performed.
3. A (Assessment): Primary working diagnosis or clinical impression and differential diagnoses strictly grounded in documented evidence.
4. P (Plan): Diagnostic workup, non-pharmacologic guidance, explicit follow-up timeline, and urgent return/red-flag precautions.
5. Medications: Extract every medication mentioned (brand or generic) with exact dose, route, frequency, and duration for OpenFDA Brand-to-INN verification.
6. Red Flags: List all emergency warning signs mentioned or clinically critical return precautions specific to this presentation.`;

function redactKnownPatientPii(text: string, intake: ClinicalIntakeData): string {
  let output = text;
  const targets: Array<[string, string]> = [
    [intake.patientName, '[REDACTED_PATIENT_NAME]'],
    [intake.patientId, '[REDACTED_PATIENT_ID]'],
    [intake.patientEmail, '[REDACTED_PATIENT_EMAIL]'],
  ];
  for (const [val, token] of targets) {
    const clean = (val || '').trim();
    if (clean.length >= 2) {
      const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      output = output.replace(new RegExp(escaped, 'gi'), token);
    }
  }
  return output;
}

export async function structureScribeTranscript(params: {
  rawTranscript: string;
  mode: ScribeRecordingMode;
  customCriteriaNotes?: string;
  intake: ClinicalIntakeData;
  privacy: PrivacyPolicyState;
  preferredProvider?: 'gemini' | 'openai';
  clinicianOverrideSpecialty?: string;
}): Promise<ScribeStructuredTransformation> {
  const transcript = params.rawTranscript.trim();
  if (!transcript) {
    throw new Error('Raw transcript is empty. Record or paste a transcript before structuring.');
  }
  const safeTranscript = params.privacy.minimizePiiToExternalAi
    ? redactKnownPatientPii(transcript, params.intake)
    : transcript;

  const criteriaNotes = (params.customCriteriaNotes || '').trim();
  const modeContext =
    params.mode === 'ambient_dialogue'
      ? 'This transcript is an ambient doctor-patient conversation (possibly bilingual Arabic/English). Separate patient-reported symptoms from clinician assessments and orders without inventing speaker details.'
      : 'This transcript is a clinician voice dictation (possibly bilingual Arabic/English). Organize dictated statements cleanly into clinical SOAP sections.';

  const safeIntakeContext = [
    params.intake.ageOrDob ? `Age/DOB: ${params.intake.ageOrDob}` : '',
    params.intake.sex ? `Sex: ${params.intake.sex}` : '',
    params.intake.chiefComplaint ? `Existing Chief Complaint: ${params.intake.chiefComplaint}` : '',
    params.intake.allergiesText ? `Existing Allergies: ${params.intake.allergiesText}` : '',
    params.intake.medicationHistoryText
      ? `Existing Medication Input: ${params.intake.medicationHistoryText}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const systemInstruction = `You are a senior medical scribe and clinical documentation specialist.
Transform the raw clinical audio transcript into a clean, accurate structured note strictly following the Standard SOAP with Medications & Red Flags criteria.

MODE CONTEXT:
${modeContext}

STRUCTURED CRITERIA RUBRIC:
${DEFAULT_SCRIBE_CRITERIA_RUBRIC}
${criteriaNotes ? `\nADDITIONAL CLINICIAN CRITERIA:\n${criteriaNotes}` : ''}

STRICT ANTI-FABRICATION RULES:
- NEVER fabricate vital signs, physical exam findings, lab values, allergies, or medication doses not explicitly spoken in the transcript or existing intake context.
- If physical exam or vital signs were not spoken, set vitalsText/clinicalObservations to empty string "" and state in objective: "Not performed / not spoken during encounter (optional)."
- Keep medication names faithful to the spoken transcript (preserving brand or INN generic names + spoken dose/frequency) in medicationHistoryText so downstream OpenFDA verification can match them accurately.
- Populate redFlags with concise, actionable warning signs relevant to the encounter (marking whether explicitly stated in encounter or standard urgent return precaution).
- Preserve bilingual clinical accuracy (write clinical SOAP cleanly in clear medical English while preserving important Arabic terms/quotes where helpful).`;

  const prompt = `${safeIntakeContext ? `Existing Intake Context:\n${safeIntakeContext}\n\n` : ''}Raw Encounter Transcript:\n"""\n${safeTranscript}\n"""`;

  const transformResp = await generateStructuredJson<RawScribeTransformPayload>({
    systemInstruction,
    prompt,
    responseSchema: SCRIBE_TRANSFORM_SCHEMA,
    preferredProvider: params.preferredProvider,
  });

  const t = transformResp.data;
  const redFlags = (t.redFlags || []).map((r) => r.trim()).filter(Boolean);

  const formattedSoapNote = [
    `S (Subjective): ${t.subjective.trim()}`,
    `O (Objective): ${t.objective.trim()}`,
    `A (Assessment): ${t.assessment.trim()}`,
    `P (Plan): ${t.plan.trim()}`,
    t.medicationHistoryText.trim()
      ? `Medications: ${t.medicationHistoryText.trim()}`
      : '',
    redFlags.length > 0 ? `Red Flags: ${redFlags.map((rf) => `- ${rf}`).join(' ')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const updatedIntake: ClinicalIntakeData = {
    ...params.intake,
    chiefComplaint: params.intake.chiefComplaint.trim() || t.chiefComplaint.trim(),
    vitalsText: params.intake.vitalsText.trim() || t.vitalsText.trim(),
    clinicalObservations:
      params.intake.clinicalObservations.trim() || t.clinicalObservations.trim(),
    labResultsText: params.intake.labResultsText.trim() || t.labResultsText.trim(),
    medicationHistoryText:
      params.intake.medicationHistoryText.trim() || t.medicationHistoryText.trim(),
    allergiesText: params.intake.allergiesText.trim() || t.allergiesText.trim(),
    rawNotes: formattedSoapNote,
  };

  const analyzed = await analyzeClinicalEncounter({
    intake: updatedIntake,
    privacy: params.privacy,
    preferredProvider: params.preferredProvider,
    clinicianOverrideSpecialty: params.clinicianOverrideSpecialty,
  });

  return {
    chiefComplaint: updatedIntake.chiefComplaint,
    subjective: t.subjective.trim(),
    objective: t.objective.trim(),
    assessment: t.assessment.trim(),
    plan: t.plan.trim(),
    vitalsText: updatedIntake.vitalsText,
    clinicalObservations: updatedIntake.clinicalObservations,
    labResultsText: updatedIntake.labResultsText,
    medicationHistoryText: updatedIntake.medicationHistoryText,
    allergiesText: updatedIntake.allergiesText,
    redFlags,
    formattedSoapNote,
    structured: analyzed.structured,
    pubmed: analyzed.pubmed,
  };
}
