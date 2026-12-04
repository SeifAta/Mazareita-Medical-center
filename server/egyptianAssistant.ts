import type { AiProviderPreference, EncounterState } from '../src/types/clinical.ts';
import {
  generateStructuredJson,
  getTtsGeminiClient,
  Type,
} from './aiProvider.ts';
import { validateEgyptianCopilotOutput } from './clinicalValidation.ts';
import {
  EGYPTIAN_CLINICAL_GLOSSARY_PROMPT,
  normalizeArabicDigitsToLatin,
} from './egyptianDialect.ts';

export interface EgyptianIntakePatch {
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
}

export interface EgyptianInteractResult {
  replyAr: string;
  replyEn: string;
  didUpdateChart: boolean;
  updateSummaryAr: string;
  updateSummaryEn: string;
  intakePatch: EgyptianIntakePatch;
}

function normalizeSexValue(raw?: string): 'Male' | 'Female' | '' | undefined {
  const val = (raw || '').trim().toLowerCase();
  if (!val) return undefined;
  if (/^(male|m|man|boy|ذكر|رجل|راجل|ولد|شاب)$/i.test(val) || /ذكر|راجل/.test(val)) {
    return 'Male';
  }
  if (/^(female|f|woman|girl|أنثى|انثى|ست|سيدة|بنت|امراة|امرأة)$/i.test(val) || /أنثى|انثى|سيدة|ست/.test(val)) {
    return 'Female';
  }
  return undefined;
}

export async function interactWithEgyptianArabic(params: {
  message: string;
  encounter: EncounterState;
  preferredProvider?: AiProviderPreference;
}): Promise<EgyptianInteractResult> {
  const { message, encounter, preferredProvider } = params;
  const minimizePii = encounter.privacy?.minimizePiiToExternalAi !== false;

  const redactedIntake = {
    patientName: minimizePii ? '[REDACTED]' : encounter.intake.patientName || 'Not documented',
    patientId: minimizePii ? '[REDACTED]' : encounter.intake.patientId || 'Not documented',
    ageOrDob: encounter.intake.ageOrDob || 'Not documented',
    sex: encounter.intake.sex || 'Not documented',
    encounterDate: encounter.intake.encounterDate || 'Not documented',
    clinicianName: encounter.intake.clinicianName || 'Not documented',
    chiefComplaint: encounter.intake.chiefComplaint || 'Not documented',
    vitalsText: encounter.intake.vitalsText || 'Not documented',
    allergiesText: encounter.intake.allergiesText || 'Not documented',
    medicationHistoryText: encounter.intake.medicationHistoryText || 'Not documented',
    labResultsText: encounter.intake.labResultsText || 'Not documented',
    clinicalObservations: encounter.intake.clinicalObservations || 'Not documented',
    rawNotes: encounter.intake.rawNotes || 'Not documented',
  };

  const structuredSummary = encounter.structured
    ? {
        specialty: encounter.structured.specialty.primarySpecialtyEn,
        soapSummary: encounter.structured.soapSummary,
        medications: encounter.structured.medications.map((m) => ({
          entry: m.originalEntry,
          brand: m.brandName,
          inn: m.innGenericName,
          dose: m.enteredDoseOrRegimen,
          warnings: m.regulatoryInfo.warnings.slice(0, 1),
          interactions: m.regulatoryInfo.drugInteractions.slice(0, 1),
        })),
        diagnoses: encounter.structured.icd10Suggestions.map((d) => ({
          code: d.code,
          description: d.description,
          status: d.diagnosisStatus,
        })),
        missingCriticalFields: encounter.structured.missingCriticalFields,
        ambiguousStatements: encounter.structured.ambiguousStatements,
      }
    : null;

  const auditSummary = (encounter.audits || []).map((a) => ({
    title: a.titleEn,
    status: a.status,
    findings: a.findings,
  }));

  const systemInstruction = `You are Sanad's Egyptian Arabic Clinical Documentation Copilot (مساعد التوثيق السريري بالعامية المصرية).
You understand Egyptian Arabic dialect (العامية المصرية), Franco-Arabic (Arabizi), MSA, and English clinical terminology seamlessly.

${EGYPTIAN_CLINICAL_GLOSSARY_PROMPT}

ROLE & CAPABILITIES:
1. Answer clinician questions about the current encounter strictly from the documented intake, OpenFDA drug checks, ICD-10 codes, 4-pillar audit results, and PubMed evidence.
2. Execute chart & patient identification updates WHENEVER the clinician instructs you to record, set, add, or update ANY field—including:
   - patientName (e.g. "سجلي اسم العيان احمد", "اسم المريض محمد حسن")
   - patientId (e.g. "رقم الهوية 123", "رقم الملف 456", "MRN 998") -> normalize digits to Latin ASCII digits (e.g. "123")
   - patientEmail (e.g. "الايميل ahmed@gmail.com")
   - ageOrDob (e.g. "عنده 55 سنة", "السن ٤٠ سنة", "مواليد 1985") -> e.g. "55 سنة" or "55"
   - sex (e.g. "ذكر / راجل" -> "Male", "أنثى / ست" -> "Female"; ONLY output "Male", "Female", or "")
   - encounterDate (YYYY-MM-DD if explicitly stated)
   - clinicianName (e.g. "الدكتور المعالج د. كريم")
   - chiefComplaint (e.g. "الشكوى الرئيسية نهجان ودوخة")
   - vitalsText (e.g. "سجل الضغط ١٣٠/٨٠ والنبض ٨٠")
   - allergiesText (e.g. "سجل حساسية من البنسلين")
   - medicationHistoryText (e.g. "زود بنادول إكسترا قرصين عند اللزوم", "بياخد كونكور ٥ الصبح")
   - labResultsText (e.g. "السكر التراكمي ٨.٥")
   - clinicalObservations (e.g. "في الكشف صدره فيه تزييق")
   - appendRawNote (any extra symptom/HPI/plan note spoken that belongs in the consultation note)
3. ZERO FABRICATION: Never invent vitals, labs, diagnoses, IDs, names, or medications not explicitly present in the encounter or the clinician's message.
4. For replyAr: respond naturally, clearly, and concisely in warm, professional Egyptian Arabic (العامية المصرية الطبية الواضحة، مثل: "تمام يا دكتور، سجلت اسم المريض أحمد ورقم الهوية 123 والسن 55 سنة.").
5. For replyEn: provide an accurate, concise English clinical equivalent of replyAr.
6. CRITICAL RULES FOR intakePatch & didUpdateChart:
   - Leave ALL intakePatch fields as empty strings "" and didUpdateChart=false ONLY if the clinician is purely asking a question without giving new patient/clinical data to record.
   - Whenever the clinician asks to record/add/set/update ANY patient or clinical detail, you MUST set didUpdateChart=true and populate the exact corresponding intakePatch field(s)!
   - For additive clinical fields (vitalsText, allergiesText, medicationHistoryText, labResultsText, clinicalObservations), combine existing non-empty values cleanly with the new entry when adding, rather than erasing existing items.
   - Leave unchanged fields as empty string "".`;

  const resp = await generateStructuredJson<EgyptianInteractResult>({
    systemInstruction,
    prompt: JSON.stringify({
      clinicianMessage: message,
      encounterContext: {
        intake: redactedIntake,
        structured: structuredSummary,
        audits: auditSummary,
        pubmedCount: encounter.pubmed?.citations?.length || 0,
      },
    }),
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        replyAr: { type: Type.STRING },
        replyEn: { type: Type.STRING },
        didUpdateChart: { type: Type.BOOLEAN },
        updateSummaryAr: { type: Type.STRING },
        updateSummaryEn: { type: Type.STRING },
        intakePatch: {
          type: Type.OBJECT,
          properties: {
            patientName: { type: Type.STRING },
            patientId: { type: Type.STRING },
            patientEmail: { type: Type.STRING },
            ageOrDob: { type: Type.STRING },
            sex: { type: Type.STRING },
            encounterDate: { type: Type.STRING },
            clinicianName: { type: Type.STRING },
            chiefComplaint: { type: Type.STRING },
            vitalsText: { type: Type.STRING },
            allergiesText: { type: Type.STRING },
            medicationHistoryText: { type: Type.STRING },
            labResultsText: { type: Type.STRING },
            clinicalObservations: { type: Type.STRING },
            appendRawNote: { type: Type.STRING },
          },
        },
      },
      required: [
        'replyAr',
        'replyEn',
        'didUpdateChart',
        'updateSummaryAr',
        'updateSummaryEn',
        'intakePatch',
      ],
    },
    preferredProvider: preferredProvider || 'gemini',
    validateOutput: (data) => validateEgyptianCopilotOutput(data),
  });

  const rawPatch = resp.data.intakePatch || {};
  const normalizedPatch: EgyptianIntakePatch = {};

  if (rawPatch.patientName?.trim()) normalizedPatch.patientName = rawPatch.patientName.trim();
  if (rawPatch.patientId?.trim()) {
    normalizedPatch.patientId = normalizeArabicDigitsToLatin(rawPatch.patientId.trim());
  }
  if (rawPatch.patientEmail?.trim()) {
    normalizedPatch.patientEmail = normalizeArabicDigitsToLatin(rawPatch.patientEmail.trim());
  }
  if (rawPatch.ageOrDob?.trim()) {
    normalizedPatch.ageOrDob = normalizeArabicDigitsToLatin(rawPatch.ageOrDob.trim());
  }
  const normSex = normalizeSexValue(rawPatch.sex);
  if (normSex) {
    normalizedPatch.sex = normSex;
  }
  if (rawPatch.encounterDate?.trim()) {
    const cleanDate = normalizeArabicDigitsToLatin(rawPatch.encounterDate.trim());
    if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      normalizedPatch.encounterDate = cleanDate;
    }
  }
  if (rawPatch.clinicianName?.trim()) normalizedPatch.clinicianName = rawPatch.clinicianName.trim();
  if (rawPatch.chiefComplaint?.trim()) normalizedPatch.chiefComplaint = rawPatch.chiefComplaint.trim();
  if (rawPatch.vitalsText?.trim()) normalizedPatch.vitalsText = rawPatch.vitalsText.trim();
  if (rawPatch.allergiesText?.trim()) normalizedPatch.allergiesText = rawPatch.allergiesText.trim();
  if (rawPatch.medicationHistoryText?.trim()) {
    normalizedPatch.medicationHistoryText = rawPatch.medicationHistoryText.trim();
  }
  if (rawPatch.labResultsText?.trim()) normalizedPatch.labResultsText = rawPatch.labResultsText.trim();
  if (rawPatch.clinicalObservations?.trim()) {
    normalizedPatch.clinicalObservations = rawPatch.clinicalObservations.trim();
  }
  if (rawPatch.appendRawNote?.trim()) normalizedPatch.appendRawNote = rawPatch.appendRawNote.trim();

  const hasAnyPatch = Object.keys(normalizedPatch).length > 0;

  return {
    replyAr: resp.data.replyAr,
    replyEn: resp.data.replyEn,
    didUpdateChart: Boolean(resp.data.didUpdateChart || hasAnyPatch),
    updateSummaryAr: resp.data.updateSummaryAr || '',
    updateSummaryEn: resp.data.updateSummaryEn || '',
    intakePatch: normalizedPatch,
  };
}

async function synthesizeWithGroqTts(text: string): Promise<{
  audioBase64: string;
  mimeType: string;
}> {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GROQ_API_KEY is not configured.');
  }

  const model = process.env.GROQ_TTS_MODEL?.trim() || 'canopylabs/orpheus-arabic-saudi';
  const voice = process.env.GROQ_TTS_VOICE?.trim() || 'sultan';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const resp = await fetch('https://api.groq.com/openai/v1/audio/speech', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        voice,
        input: text,
        response_format: 'wav',
      }),
      signal: controller.signal,
    });

    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new Error(`Groq TTS HTTP ${resp.status}: ${errBody.slice(0, 200)}`);
    }

    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length === 0) {
      throw new Error('Groq TTS returned empty audio.');
    }

    return {
      audioBase64: buf.toString('base64'),
      mimeType: 'audio/wav',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function synthesizeEgyptianArabicSpeech(params: {
  text: string;
  styleHint?: string;
  preferredProvider?: AiProviderPreference;
}): Promise<{
  audioBase64: string;
  mimeType: string;
  fallbackBrowserSpeech?: boolean;
}> {
  const cleanText = params.text.trim().slice(0, 2400);
  if (!cleanText) {
    throw new Error('Text is required for speech synthesis.');
  }

  const hasGroq = Boolean(process.env.GROQ_API_KEY?.trim());
  const useGroqOnly = params.preferredProvider !== 'gemini' && hasGroq;

  if (useGroqOnly) {
    try {
      return await synthesizeWithGroqTts(cleanText);
    } catch {
      return {
        audioBase64: '',
        mimeType: '',
        fallbackBrowserSpeech: true,
      };
    }
  }

  try {
    const ttsAi = getTtsGeminiClient();
    const style =
      params.styleHint ||
      'Warm, calm, empathetic Egyptian Arabic clinician speaking clearly in natural Egyptian dialect';

    const response = await ttsAi.models.generateContent({
      model: 'gemini-3.8-flash-lite-tts',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: cleanText,
              speechMetadata: {
                style,
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: 'Kore' },
          },
        },
      },
    });

    const inlinePart = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
    const base64Audio = inlinePart?.data;
    if (!base64Audio) {
      throw new Error('Speech synthesis returned empty audio.');
    }

    return {
      audioBase64: base64Audio,
      mimeType: inlinePart?.mimeType || 'audio/wav',
    };
  } catch {
    if (hasGroq) {
      try {
        return await synthesizeWithGroqTts(cleanText);
      } catch {
        return {
          audioBase64: '',
          mimeType: '',
          fallbackBrowserSpeech: true,
        };
      }
    }
    return {
      audioBase64: '',
      mimeType: '',
      fallbackBrowserSpeech: true,
    };
  }
}
