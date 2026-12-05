import type {
  AiProviderPreference,
  ClinicalIntakeData,
  PrivacyPolicyState,
  PubMedEvidenceBundle,
  ScribeDialect,
  ScribeEngine,
  ScribeRecordingMode,
  ScribeTranscriptSegment,
  StructuredClinicalRecord,
} from '../src/types/clinical.ts';
import { generateStructuredJson, getGeminiClient, Type } from './aiProvider.ts';
import { analyzeClinicalEncounter } from './clinicalEngine.ts';
import {
  validateDialectRestorationOutput,
  validateScribeTransformOutput,
} from './clinicalValidation.ts';
import { EGYPTIAN_CLINICAL_GLOSSARY_PROMPT } from './egyptianDialect.ts';

export const MAX_SCRIBE_AUDIO_BYTES = 25 * 1024 * 1024; // 25 MB upload limit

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

export interface ScribeTranscriptionResult {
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

function normalizeAudioMimeForGemini(mimeType: string, filename: string): string {
  const clean = (mimeType || '').toLowerCase().split(';')[0].trim();
  if (clean === 'audio/m4a' || clean === 'audio/x-m4a' || clean === 'video/mp4') {
    return 'audio/mp4';
  }
  if (clean === 'video/webm') return 'audio/webm';
  if (clean === 'application/ogg') return 'audio/ogg';
  if (clean.startsWith('audio/') && clean !== 'audio/octet-stream') {
    return clean;
  }
  const ext = (filename.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '').toLowerCase();
  if (ext === 'mp3' || ext === 'mpga' || ext === 'mpeg') return 'audio/mp3';
  if (ext === 'wav') return 'audio/wav';
  if (ext === 'm4a' || ext === 'mp4') return 'audio/mp4';
  if (ext === 'ogg' || ext === 'oga') return 'audio/ogg';
  if (ext === 'flac') return 'audio/flac';
  return 'audio/webm';
}

function buildSegmentsFromTranscript(rawTranscript: string): ScribeTranscriptSegment[] {
  const lines = rawTranscript
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const chunks =
    lines.length > 1
      ? lines
      : rawTranscript
          .split(/(?<=[.!؟\n])\s+/)
          .map((s) => s.trim())
          .filter(Boolean);

  return chunks.map((text, idx) => ({
    id: idx,
    startSeconds: idx * 4,
    endSeconds: (idx + 1) * 4,
    text,
  }));
}

export async function transcribeAudioWithGemini(params: {
  audioBuffer: Buffer;
  originalName: string;
  mimeType: string;
  mode: ScribeRecordingMode;
  dialect?: ScribeDialect;
}): Promise<ScribeTranscriptionResult> {
  validateAudioUpload(params.mimeType, params.originalName, params.audioBuffer.length);
  const ai = getGeminiClient();
  const mimeType = normalizeAudioMimeForGemini(params.mimeType, params.originalName);
  const base64Audio = params.audioBuffer.toString('base64');
  const dialect = params.dialect || 'auto_eg_en';

  const modeDirective =
    params.mode === 'ambient_dialogue'
      ? 'This is a doctor-patient clinical consultation. When speaker turns are clear, prefix lines with "الطبيب:" and "المريض:" (or "Doctor:" / "Patient:").'
      : 'This is a clinician voice dictation.';

  const dialectDirective =
    dialect === 'ar_eg'
      ? 'The speakers use Egyptian Arabic dialect (العامية المصرية). Transcribe verbatim in Egyptian Arabic script—preserve Egyptian colloquial clinical words (e.g., نهجان، دوخة، زغللة، حرقان، مغص، برشام، على الريق، تكسير في الجسم) and do NOT translate them into Modern Standard Arabic or English. Keep spoken English medical terms or medication names (like Concor, Panadol, Augmentin, Glucophage, mg, BP) accurate.'
      : dialect === 'en'
        ? 'Transcribe verbatim in English, preserving exact medical terminology, vital signs, and medication names/dosages.'
        : 'Speakers may speak Egyptian Arabic dialect (العامية المصرية), English, or code-switch mid-sentence between Egyptian Arabic and English medical terms/medications (e.g., "عنده chest pain ونهجان بقاله يومين وبياخد Concor 5 mg الصبح"). Transcribe verbatim preserving Egyptian Arabic words in Arabic script and English clinical/drug terms accurately without translating.';

  const promptText = `Transcribe this clinical audio accurately. ${modeDirective} ${dialectDirective} Output ONLY the verbatim transcript text with no commentary or markdown fences.`;

  const response = await ai.models.generateContent({
    model: 'gemini-3.5-transcribe',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: base64Audio,
          },
        },
        { text: promptText },
      ],
    },
  });

  const rawTranscript = (response.text ?? '').trim();
  if (!rawTranscript) {
    throw new Error(
      'No clear speech was detected in the recording. Check your microphone input and try again.'
    );
  }

  const hasArabic = /[\u0600-\u06FF]/.test(rawTranscript);
  const hasLatin = /[A-Za-z]{2,}/.test(rawTranscript);
  const detectedLanguage =
    dialect === 'en'
      ? 'en'
      : hasArabic && hasLatin
        ? 'ar-EG + en'
        : hasArabic
          ? 'ar-EG'
          : 'en';

  return {
    rawTranscript,
    detectedLanguage,
    durationSeconds: 0,
    segments: buildSegmentsFromTranscript(rawTranscript),
    modelUsed: 'gemini-3.5-transcribe',
    transcribedAt: new Date().toISOString(),
  };
}

const EGYPTIAN_COLLOQUIAL_MARKERS_RE =
  /(?:^|\s)(?:حاسس|بقالي|بقاله|نهجان|دوخة|مفيش|معنديش|باخد|بياخد|برشام|وجع|كحة|دلوقتي|عايز|محتاج|إيه|ليه|إزاي|أيوة|عشان|كده|زغللة|همدان|تكسير|تزييق|على الريق)(?:\s|$|[،.!؟])/;
const FORMAL_MSA_MARKERS_RE =
  /(?:أشعر\s+ب|أعاني\s+من|منذ\s+|لا\s+أستطيع|لا\s+يمكنني|ليس\s+لدي|أتناول|يتناول|سعال|دوار|غثيان|ضيق\s+في\s+التنفس|ارتفاع\s+في\s+درجة\s+الحرارة|بعد\s+تناول\s+الطعام|على\s+معدة\s+فارغة|الآن\b|ماذا\b|لماذا\b|كيف\b)/;

async function restoreEgyptianDialectTranscript(params: {
  rawTranscript: string;
  segments: ScribeTranscriptSegment[];
  dialect: ScribeDialect;
  mode: ScribeRecordingMode;
}): Promise<{
  rawTranscript: string;
  segments: ScribeTranscriptSegment[];
  restored: boolean;
}> {
  const hasArabic = /[\u0600-\u06FF]/.test(params.rawTranscript);
  if (!hasArabic || params.dialect === 'en') {
    return {
      rawTranscript: params.rawTranscript,
      segments: params.segments,
      restored: false,
    };
  }

  // Fast-path: if Whisper already produced Egyptian dialect without formal MSA markers, skip extra LLM round-trip
  if (
    EGYPTIAN_COLLOQUIAL_MARKERS_RE.test(params.rawTranscript) &&
    !FORMAL_MSA_MARKERS_RE.test(params.rawTranscript)
  ) {
    return {
      rawTranscript: params.rawTranscript,
      segments: params.segments,
      restored: true,
    };
  }

  try {
    const modeNote =
      params.mode === 'ambient_dialogue'
        ? 'Ambient doctor-patient dialogue (preserve speaker cues if present).'
        : 'Clinician dictation.';

    const mixedRule =
      params.dialect === 'auto_eg_en'
        ? 'Keep any English words, phrases, or medical terms 100% unchanged in English; ONLY restore Arabic segments/clauses from MSA into natural spoken Egyptian Arabic.'
        : 'Restore the Arabic phrasing from Modern Standard Arabic (الفصحى) into natural spoken Egyptian Arabic (العامية المصرية), while keeping any spoken English medical/drug names intact.';

    const includeMultiSegments = params.segments.length > 1;
    const expectedSegCount = includeMultiSegments ? params.segments.length : 0;

    const resp = await generateStructuredJson<{
      egyptianTranscript: string;
      segmentTexts: string[];
    }>({
      systemInstruction: `You are a strict verbatim Egyptian Arabic (العامية المصرية) speech-to-text dialect restorer for clinical audio.
Whisper ASR frequently converts spoken Egyptian Arabic audio into formal Modern Standard Arabic (الفصحى). Your ONLY job is to convert MSA wording/grammar back into authentic spoken Egyptian Arabic as spoken in Cairo clinics—WITHOUT changing, summarizing, adding, or omitting a single clinical fact.

${modeNote}
${mixedRule}

STRICT CONVERSION RULES:
1. Convert formal MSA words/grammar into natural spoken Egyptian Arabic:
   - أشعر بـ / أعاني من -> حاسس بـ / عندي / باشتكي من
   - منذ يومين / منذ فترة -> بقالي يومين / بقاله يومين / بقالي فترة
   - لا أستطيع / لا يمكنني -> مش قادر / مش عارف
   - لا يوجد / ليس لدي -> مفيش / معنديش
   - أتناول / يأخذ -> باخد / بياخد
   - ألم / صداع / دوار / غثيان / سعال / ضيق في التنفس / ارتفاع في درجة الحرارة -> وجع / صداع / دوخة / غممان نفس / كحة / نهجان أو كتمة نفس / سخونية
   - بعد تناول الطعام / على معدة فارغة -> بعد الأكل / على الريق
   - هذا / هذه / ذلك / ماذا / لماذا / كيف / نعم / الآن -> ده / دي / كده / إيه / ليه / إزاي / أيوة / دلوقتي
   - أريد / أحتاج -> عايز / محتاج
2. ZERO FABRICATION & ZERO OMISSION: Preserve EVERY symptom, duration, vital sign, lab number, medication brand/generic name, dose, frequency, allergy, and negation exactly.
3. Preserve segmentTexts with ${expectedSegCount} item(s). If input segments is empty, return [].`,
      prompt: JSON.stringify({
        whisperTranscript: params.rawTranscript,
        segments: includeMultiSegments ? params.segments.map((s) => s.text) : [],
      }),
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          egyptianTranscript: { type: Type.STRING },
          segmentTexts: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ['egyptianTranscript', 'segmentTexts'],
      },
      timeoutMs: 6500,
      maxTokensOverride: 900,
      validateOutput: (data) => validateDialectRestorationOutput(data, params.rawTranscript),
    });

    const restoredText = (resp.data?.egyptianTranscript || '').trim();
    if (!restoredText) {
      return {
        rawTranscript: params.rawTranscript,
        segments: params.segments,
        restored: false,
      };
    }

    const restoredSegments =
      includeMultiSegments &&
      Array.isArray(resp.data.segmentTexts) &&
      resp.data.segmentTexts.length === params.segments.length
        ? params.segments.map((seg, i) => ({
            ...seg,
            text: (resp.data.segmentTexts[i] || seg.text).trim(),
          }))
        : params.segments.length === 1
          ? [{ ...params.segments[0], text: restoredText }]
          : params.segments;

    return {
      rawTranscript: restoredText,
      segments: restoredSegments,
      restored: true,
    };
  } catch {
    return {
      rawTranscript: params.rawTranscript,
      segments: params.segments,
      restored: false,
    };
  }
}

export async function transcribeAudioWithGroq(params: {
  audioBuffer: Buffer;
  originalName: string;
  mimeType: string;
  mode: ScribeRecordingMode;
  dialect?: ScribeDialect;
}): Promise<ScribeTranscriptionResult> {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'GROQ_API_KEY is not configured in Settings > Secrets. Switch Scribe engine to Auto/Gemini or add your Groq API key.'
    );
  }

  validateAudioUpload(params.mimeType, params.originalName, params.audioBuffer.length);

  const model = process.env.GROQ_WHISPER_MODEL?.trim() || 'whisper-large-v3';
  const filename = sanitizeAudioFilename(params.originalName, params.mimeType);
  const cleanMime = (params.mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
  const dialect = params.dialect || 'auto_eg_en';

  // Pure spoken dialect context prompt (<= 224 tokens) so Whisper decoder avoids MSA framing
  const promptHint =
    dialect === 'en'
      ? 'Clinical consultation or dictation in English. Keep exact vitals, labs, medications (Concor, Panadol, Augmentin, Glucophage, Ventolin), and dosages.'
      : dialect === 'ar_eg'
        ? params.mode === 'ambient_dialogue'
          ? 'أهلاً يا دكتور، حاسس بنهجان ودوخة بقالهم يومين ومش قادر آخد نفسي، فيه وجع في صدري وزغللة وتكسير في جسمي، باخد برشام كونكور ٥ الصبح وبنادول وأوجمنتين، ومفيش حساسية معروفة.'
          : 'المريض عنده نهجان ودوخة بقالهم يومين، بياخد كونكور ٥ الصبح وجلوكوفاج بعد الأكل، مفيش حساسية معروفة، لو حصل وجع في الصدر يطلع على الطوارئ فوراً.'
        : 'إزيك يا دكتور، حاسس بـ chest pain ونهجان بقالهم يومين، باخد Concor 5 mg الصبح وبنادول عند اللزوم، مفيش حساسية معروفة، المتابعة بعد أسبوع.';

  const form = new FormData();
  const blob = new Blob([new Uint8Array(params.audioBuffer)], { type: cleanMime });
  form.append('file', blob, filename);
  form.append('model', model);
  form.append('response_format', 'verbose_json');
  form.append('temperature', '0');
  form.append('prompt', promptHint);
  if (dialect === 'ar_eg') {
    form.append('language', 'ar');
  } else if (dialect === 'en') {
    form.append('language', 'en');
  }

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

    const initialTranscript = (payload.text || '').trim();
    if (!initialTranscript) {
      throw new Error(
        'No clear speech was detected in the recording. Check your microphone input and try again.'
      );
    }

    const initialSegments: ScribeTranscriptSegment[] = Array.isArray(payload.segments)
      ? payload.segments
          .map((seg, idx) => ({
            id: typeof seg.id === 'number' ? seg.id : idx,
            startSeconds: typeof seg.start === 'number' ? Number(seg.start.toFixed(1)) : 0,
            endSeconds: typeof seg.end === 'number' ? Number(seg.end.toFixed(1)) : 0,
            text: (seg.text || '').trim(),
          }))
          .filter((seg) => seg.text.length > 0)
      : [];

    const lastEnd =
      initialSegments.length > 0 ? initialSegments[initialSegments.length - 1].endSeconds : 0;
    const durationSeconds =
      typeof payload.duration === 'number' && payload.duration > 0
        ? Number(payload.duration.toFixed(1))
        : lastEnd;

    const dialectResult = await restoreEgyptianDialectTranscript({
      rawTranscript: initialTranscript,
      segments: initialSegments,
      dialect,
      mode: params.mode,
    });

    const rawLang = (payload.language || 'auto').trim();
    const detectedLanguage =
      rawLang === 'arabic' || rawLang === 'ar'
        ? dialect === 'ar_eg' || dialectResult.restored
          ? 'ar-EG'
          : 'ar-EG / ar'
        : rawLang;

    return {
      rawTranscript: dialectResult.rawTranscript,
      detectedLanguage,
      durationSeconds,
      segments: dialectResult.segments,
      modelUsed: dialectResult.restored ? `${model} + EGY-dialect` : model,
      transcribedAt: new Date().toISOString(),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function transcribeMedicalAudio(params: {
  audioBuffer: Buffer;
  originalName: string;
  mimeType: string;
  mode: ScribeRecordingMode;
  dialect?: ScribeDialect;
  engine?: ScribeEngine;
}): Promise<ScribeTranscriptionResult> {
  const engine = params.engine || 'auto';
  const hasGemini = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasGroq = Boolean(process.env.GROQ_API_KEY?.trim());

  if (engine === 'groq') {
    return transcribeAudioWithGroq(params);
  }
  if (engine === 'gemini') {
    try {
      return await transcribeAudioWithGemini(params);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (hasGroq && /403|CONSUMER_SUSPENDED|PERMISSION_DENIED|suspended/i.test(msg)) {
        return transcribeAudioWithGroq(params);
      }
      throw err;
    }
  }

  // Auto mode: prefer Groq Whisper Large v3 when configured (avoids suspended Gemini projects)
  if (hasGroq) {
    return transcribeAudioWithGroq(params);
  }
  if (hasGemini) {
    return transcribeAudioWithGemini(params);
  }

  throw new Error(
    'No transcription provider is configured. Set GROQ_API_KEY or GEMINI_API_KEY in Settings > Secrets.'
  );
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
  preferredProvider?: AiProviderPreference;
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

  const systemInstruction = `You are a senior medical scribe and clinical documentation specialist fluent in Egyptian Arabic dialect (العامية المصرية), MSA, and English clinical prose.
Transform the raw clinical audio transcript into a clean, accurate structured note strictly following the Standard SOAP with Medications & Red Flags criteria.

${EGYPTIAN_CLINICAL_GLOSSARY_PROMPT}

MODE CONTEXT:
${modeContext}

STRUCTURED CRITERIA RUBRIC:
${DEFAULT_SCRIBE_CRITERIA_RUBRIC}
${criteriaNotes ? `\nADDITIONAL CLINICIAN CRITERIA:\n${criteriaNotes}` : ''}

STRICT ANTI-FABRICATION RULES:
- NEVER fabricate vital signs, physical exam findings, lab values, allergies, or medication doses not explicitly spoken in the transcript or existing intake context.
- If physical exam or vital signs were not spoken, set vitalsText/clinicalObservations to empty string "" and state in objective: "Not performed / not spoken during encounter (optional)."
- Keep medication names faithful to the spoken transcript, normalizing Egyptian Arabic brand names alongside Latin names (e.g. "كونكور ٥ ملجم الصبح (Concor 5 mg daily)" or "بنادول قرصين عند اللزوم (Panadol 2 tabs PRN)") in medicationHistoryText so downstream OpenFDA verification can match them accurately.
- Populate redFlags with concise, actionable warning signs relevant to the encounter (marking whether explicitly stated in encounter or standard urgent return precaution).
- Preserve bilingual clinical accuracy (write clinical SOAP cleanly in clear medical English while preserving important Egyptian Arabic patient quotes/terms where helpful).`;

  const prompt = `${safeIntakeContext ? `Existing Intake Context:\n${safeIntakeContext}\n\n` : ''}Raw Encounter Transcript:\n"""\n${safeTranscript}\n"""`;

  const transformResp = await generateStructuredJson<RawScribeTransformPayload>({
    systemInstruction,
    prompt,
    responseSchema: SCRIBE_TRANSFORM_SCHEMA,
    preferredProvider: params.preferredProvider,
    validateOutput: (data) => validateScribeTransformOutput(data, transcript, params.intake),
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
