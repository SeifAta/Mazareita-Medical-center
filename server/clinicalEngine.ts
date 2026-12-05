import crypto from 'node:crypto';
import type {
  AiProviderPreference,
  ArabicPackDialect,
  AuditCheckResult,
  AuditStatus,
  ClinicalFieldItem,
  ClinicalIntakeData,
  EncounterState,
  Icd10Suggestion,
  MedicationIntelligenceItem,
  PatientInstructionPack,
  PrivacyPolicyState,
  ProvenanceStatus,
  PubMedEvidenceBundle,
  StructuredClinicalRecord,
} from '../src/types/clinical.ts';
import { generateStructuredJson, Type } from './aiProvider.ts';
import {
  validateAndSanitizeAnalysisOutput,
  validateAuditOutput,
  validatePatientPackOutput,
} from './clinicalValidation.ts';
import {
  EGYPTIAN_CLINICAL_GLOSSARY_PROMPT,
  normalizeArabicDigitsToLatin,
  resolveArabicDrugAlias,
} from './egyptianDialect.ts';
import {
  lookupOpenFdaDrug,
  searchIcd10Registry,
  searchPubMedEvidence,
} from './externalApis.ts';
import { computeEvidenceCodingAudit } from '../src/utils/evidenceAudit.ts';

function sanitizeProvenance(val: unknown): ProvenanceStatus {
  if (
    val === 'documented' ||
    val === 'inferred' ||
    val === 'missing' ||
    val === 'needs_verification'
  ) {
    return val;
  }
  return 'needs_verification';
}

function buildRedactedContext(intake: ClinicalIntakeData, minimizePii: boolean): string {
  const safeName = minimizePii ? '[REDACTED_PATIENT_NAME]' : intake.patientName || '[UNSPECIFIED]';
  const safeId = minimizePii ? '[REDACTED_PATIENT_ID]' : intake.patientId || '[UNSPECIFIED]';
  const safeEmail = minimizePii
    ? '[REDACTED_PATIENT_EMAIL]'
    : intake.patientEmail || '[UNSPECIFIED]';

  const attachmentText = (intake.attachments || [])
    .map((a) => `- Attachment (${a.name}): ${a.extractedText.slice(0, 1200)}`)
    .join('\n');

  const soapBlock = intake.soapInput
    ? [
        intake.soapInput.subjective ? `S (Subjective): ${intake.soapInput.subjective}` : '',
        intake.soapInput.objective ? `O (Objective): ${intake.soapInput.objective}` : '',
        intake.soapInput.assessment ? `A (Assessment): ${intake.soapInput.assessment}` : '',
        intake.soapInput.plan ? `P (Plan): ${intake.soapInput.plan}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  return [
    `Patient Identifier (redacted if privacy mode active): Name=${safeName}, ID=${safeId}, Email=${safeEmail}`,
    `Age/DOB: ${intake.ageOrDob || 'Not documented'}`,
    `Sex: ${intake.sex || 'Not documented'}`,
    `Encounter Date: ${intake.encounterDate || 'Not documented'}`,
    `Chief Complaint: ${intake.chiefComplaint || 'Not documented'}`,
    `Vital Signs Input: ${intake.vitalsText || 'Not documented'}`,
    `Clinical Observations: ${intake.clinicalObservations || 'Not documented'}`,
    `Labs & Investigations: ${intake.labResultsText || 'Not documented'}`,
    `Medication History Input: ${intake.medicationHistoryText || 'Not documented'}`,
    `Allergies Input: ${intake.allergiesText || 'Not documented'}`,
    soapBlock ? `Clinician SOAP Note Input:\n${soapBlock}` : '',
    `Raw Consultation Notes:\n${intake.rawNotes || 'Not documented'}`,
    `Physical Exam & Vitals Policy: ${
      intake.encounterWithoutExam
        ? 'Clinician explicitly marked physical examination and vital signs as not performed / optional for this encounter.'
        : 'Physical examination and vital signs are optional when not performed (e.g., telemedicine, follow-up, consultation, medication or lab review).'
    }`,
    attachmentText ? `Attachments:\n${attachmentText}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

interface RawAiAnalysisPayload {
  specialty: {
    primarySpecialtyEn: string;
    primarySpecialtyAr: string;
    secondarySpecialties: Array<{ nameEn: string; nameAr: string }>;
    confidenceScore: number;
    isAmbiguous: boolean;
    uncertaintyNoteEn: string;
    uncertaintyNoteAr: string;
    rationaleEn: string;
    rationaleAr: string;
  };
  coreFields: Array<{
    domain: string;
    labelAr: string;
    labelEn: string;
    value: string;
    provenance: ProvenanceStatus;
    sourceExcerpt?: string;
    verificationNote?: string;
  }>;
  specialtyFields: Array<{
    domain: string;
    labelAr: string;
    labelEn: string;
    value: string;
    provenance: ProvenanceStatus;
    sourceExcerpt?: string;
    verificationNote?: string;
  }>;
  ambiguousStatements: string[];
  missingCriticalFields: string[];
  medications: Array<{
    originalEntry: string;
    enteredDoseOrRegimen: string;
    brandName: string;
    innGenericName: string;
    isAmbiguousBrand: boolean;
    ambiguousNote: string;
  }>;
  diagnosisConcepts: Array<{
    clinicalTerm: string;
    diagnosisStatus: 'confirmed' | 'suspected';
    insufficientDocumentation: boolean;
    documentationGapNote: string;
    rationale: string;
  }>;
  soapSummary: {
    subjective: string;
    objective: string;
    assessment: string;
    plan: string;
  };
  pubmedSearchQuery: string;
}

const ANALYSIS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    specialty: {
      type: Type.OBJECT,
      properties: {
        primarySpecialtyEn: { type: Type.STRING },
        primarySpecialtyAr: { type: Type.STRING },
        secondarySpecialties: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              nameEn: { type: Type.STRING },
              nameAr: { type: Type.STRING },
            },
            required: ['nameEn', 'nameAr'],
          },
        },
        confidenceScore: { type: Type.NUMBER },
        isAmbiguous: { type: Type.BOOLEAN },
        uncertaintyNoteEn: { type: Type.STRING },
        uncertaintyNoteAr: { type: Type.STRING },
        rationaleEn: { type: Type.STRING },
        rationaleAr: { type: Type.STRING },
      },
      required: [
        'primarySpecialtyEn',
        'primarySpecialtyAr',
        'secondarySpecialties',
        'confidenceScore',
        'isAmbiguous',
        'uncertaintyNoteEn',
        'uncertaintyNoteAr',
        'rationaleEn',
        'rationaleAr',
      ],
    },
    coreFields: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          domain: { type: Type.STRING },
          labelAr: { type: Type.STRING },
          labelEn: { type: Type.STRING },
          value: { type: Type.STRING },
          provenance: { type: Type.STRING },
          sourceExcerpt: { type: Type.STRING },
          verificationNote: { type: Type.STRING },
        },
        required: ['domain', 'labelAr', 'labelEn', 'value', 'provenance'],
      },
    },
    specialtyFields: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          domain: { type: Type.STRING },
          labelAr: { type: Type.STRING },
          labelEn: { type: Type.STRING },
          value: { type: Type.STRING },
          provenance: { type: Type.STRING },
          sourceExcerpt: { type: Type.STRING },
          verificationNote: { type: Type.STRING },
        },
        required: ['domain', 'labelAr', 'labelEn', 'value', 'provenance'],
      },
    },
    ambiguousStatements: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    missingCriticalFields: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    medications: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          originalEntry: { type: Type.STRING },
          enteredDoseOrRegimen: { type: Type.STRING },
          brandName: { type: Type.STRING },
          innGenericName: { type: Type.STRING },
          isAmbiguousBrand: { type: Type.BOOLEAN },
          ambiguousNote: { type: Type.STRING },
        },
        required: [
          'originalEntry',
          'enteredDoseOrRegimen',
          'brandName',
          'innGenericName',
          'isAmbiguousBrand',
          'ambiguousNote',
        ],
      },
    },
    diagnosisConcepts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          clinicalTerm: { type: Type.STRING },
          diagnosisStatus: { type: Type.STRING },
          insufficientDocumentation: { type: Type.BOOLEAN },
          documentationGapNote: { type: Type.STRING },
          rationale: { type: Type.STRING },
        },
        required: [
          'clinicalTerm',
          'diagnosisStatus',
          'insufficientDocumentation',
          'documentationGapNote',
          'rationale',
        ],
      },
    },
    soapSummary: {
      type: Type.OBJECT,
      properties: {
        subjective: { type: Type.STRING },
        objective: { type: Type.STRING },
        assessment: { type: Type.STRING },
        plan: { type: Type.STRING },
      },
      required: ['subjective', 'objective', 'assessment', 'plan'],
    },
    pubmedSearchQuery: { type: Type.STRING },
  },
  required: [
    'specialty',
    'coreFields',
    'specialtyFields',
    'ambiguousStatements',
    'missingCriticalFields',
    'medications',
    'diagnosisConcepts',
    'soapSummary',
    'pubmedSearchQuery',
  ],
};

export async function analyzeClinicalEncounter(params: {
  intake: ClinicalIntakeData;
  privacy: PrivacyPolicyState;
  preferredProvider?: AiProviderPreference;
  clinicianOverrideSpecialty?: string;
}): Promise<{
  structured: StructuredClinicalRecord;
  pubmed: PubMedEvidenceBundle;
}> {
  const { intake, privacy, preferredProvider, clinicianOverrideSpecialty } = params;
  const clinicalContext = buildRedactedContext(intake, privacy.minimizePiiToExternalAi);

  const systemInstruction = `You are a clinical informatics and medical documentation specialist fluent in Egyptian Arabic dialect (العامية المصرية), Modern Standard Arabic, English, and Franco-Arabic medical code-switching.

${EGYPTIAN_CLINICAL_GLOSSARY_PROMPT}

CRITICAL SAFETY RULES (ZERO FABRICATION):
1. NEVER invent vital signs, physical exam findings, lab results, diagnoses, allergies, or history not explicitly present in the encounter text.
2. For any absent domain, set value to "Not documented / غير موثق" and provenance to "missing" (or if Physical Exam / Vitals are marked optional or not performed for a non-acute encounter, note "Not performed (optional) / لم يُجرَ (اختياري)" without treating them as critical failures).
3. Use provenance strictly from: "documented" (explicitly stated in input), "inferred" (clinically implied, must be verified), "missing" (absent), "needs_verification" (ambiguous or incomplete).
4. Dynamically infer the most relevant medical specialty (and any secondary specialties) strictly from the encounter symptoms, findings, and treatment context. If ambiguous or multi-system, set isAmbiguous=true and explain clearly.
5. Generate coreFields covering relevant universal clinical domains (chief_complaint, hpi, pmh, surgical_history, family_history, social_history, medications, allergies, ros, vital_signs, physical_exam, investigations, assessment, differential_diagnoses, management_plan, medication_orders, follow_up) and specialtyFields ONLY for fields clinically relevant to this encounter. Never include irrelevant specialty fields. Physical examination and vital signs are OPTIONAL when not performed; do NOT add them to missingCriticalFields unless urgent acute instability explicitly requires them.
6. For medications: preserve exact originalEntry (even if written in Egyptian Arabic like "كونكور ٥ ملجم الصبح" or "بنادول قرصين عند اللزوم"), separate enteredDoseOrRegimen, and normalize brandName in Latin/English (e.g., "Concor", "Panadol", "Augmentin") and innGenericName in International Nonproprietary Name Latin/English (e.g., "Bisoprolol", "Paracetamol / Acetaminophen", "Amoxicillin / Clavulanic acid") so OpenFDA lookup resolves accurately. If a brand name could map to multiple combinations or strengths (especially regional/Egyptian vs international brands), set isAmbiguousBrand=true. NEVER substitute or change the clinician's entered drug.
7. For diagnosisConcepts: ALWAYS output clean English medical diagnosis search terms (NOT fabricated ICD-10 codes and NOT raw Arabic—external NLM lookup requires English terms), even when the clinical note was written in Egyptian Arabic dialect. Mark diagnosisStatus as "confirmed" or "suspected", and flag insufficientDocumentation=true if supporting objective criteria are missing.
8. Generate a focused English PubMed query (pubmedSearchQuery) targeting systematic reviews, guidelines, or core clinical management relevant to the encounter's primary clinical question. If the encounter lacks enough clinical detail for a literature query, return an empty string.`;

  const aiResp = await generateStructuredJson<RawAiAnalysisPayload>({
    systemInstruction,
    prompt: `Analyze and structure the following encounter:\n\n${clinicalContext}`,
    responseSchema: ANALYSIS_SCHEMA,
    preferredProvider,
    validateOutput: (data) => validateAndSanitizeAnalysisOutput(data, intake),
  });

  const raw = aiResp.data;

  const coreFields: ClinicalFieldItem[] = (raw.coreFields || []).map((f, idx) => ({
    id: `core_${idx}_${f.domain || 'item'}`,
    domain: f.domain || 'general',
    labelAr: f.labelAr || f.labelEn || 'حقل سريري',
    labelEn: f.labelEn || f.domain || 'Clinical Field',
    value: f.value || 'Not documented / غير موثق',
    provenance: sanitizeProvenance(f.provenance),
    sourceExcerpt: f.sourceExcerpt || '',
    verificationNote: f.verificationNote || '',
  }));

  const specialtyFields: ClinicalFieldItem[] = (raw.specialtyFields || []).map((f, idx) => ({
    id: `spec_${idx}_${f.domain || 'item'}`,
    domain: f.domain || 'specialty',
    labelAr: f.labelAr || f.labelEn || 'حقل تخصصي',
    labelEn: f.labelEn || f.domain || 'Specialty Field',
    value: f.value || 'Not documented / غير موثق',
    provenance: sanitizeProvenance(f.provenance),
    sourceExcerpt: f.sourceExcerpt || '',
    verificationNote: f.verificationNote || '',
  }));

  // Run OpenFDA drug lookups, NLM ICD-10 registry lookups, and PubMed search concurrently
  const [medications, icd10Suggestions, pubmed] = await Promise.all([
    Promise.all(
      (raw.medications || []).map(async (med, idx): Promise<MedicationIntelligenceItem> => {
        const alias =
          resolveArabicDrugAlias(med.brandName || med.originalEntry) ||
          resolveArabicDrugAlias(med.innGenericName);
        const normalizedBrand = med.brandName || alias?.brandLatin || '';
        const normalizedInn = med.innGenericName || alias?.inn || '';

        const lookup = await lookupOpenFdaDrug({
          brandOrTerm: normalizedBrand || normalizeArabicDigitsToLatin(med.originalEntry),
          innCandidate: normalizedInn,
        });

        const primaryCandidate = lookup.candidates[0];
        const distinctGenerics = new Set(
          lookup.candidates.map((c) => c.genericName.toLowerCase()).filter(Boolean)
        );
        const multipleMatches = distinctGenerics.size > 1 || med.isAmbiguousBrand;

        let verificationStatus: MedicationIntelligenceItem['verificationStatus'] =
          'inn_resolved_no_fda_match';
        if (lookup.serviceError && lookup.candidates.length === 0) {
          verificationStatus = 'service_unavailable';
        } else if (lookup.candidates.length > 0 && multipleMatches) {
          verificationStatus = 'ambiguous_needs_review';
        } else if (lookup.candidates.length > 0) {
          verificationStatus = 'verified_openfda';
        }

        return {
          id: `med_${idx}_${crypto.randomUUID().slice(0, 6)}`,
          originalEntry: med.originalEntry,
          enteredDoseOrRegimen: med.enteredDoseOrRegimen || '',
          brandName: normalizedBrand || primaryCandidate?.brandName || '',
          innGenericName: normalizedInn || primaryCandidate?.genericName || '',
          activeIngredients: primaryCandidate?.activeIngredients || (normalizedInn ? [normalizedInn] : []),
          strength: primaryCandidate?.strength || '',
          dosageForm: primaryCandidate?.dosageForm || '',
          route: primaryCandidate?.route || '',
          isAmbiguousBrand: multipleMatches,
          ambiguousNote:
            med.ambiguousNote ||
            (distinctGenerics.size > 1
              ? 'Multiple active ingredient formulations matched in OpenFDA; verify exact product.'
              : ''),
          regulatoryInfo: {
            warnings: primaryCandidate?.warnings || [],
            contraindications: primaryCandidate?.contraindications || [],
            adverseReactions: primaryCandidate?.adverseReactions || [],
            drugInteractions: primaryCandidate?.drugInteractions || [],
            indicationsAndUsage: primaryCandidate?.indicationsAndUsage || [],
          },
          openFdaCandidates: lookup.candidates,
          selectedCandidateSetId: primaryCandidate?.setId,
          openFdaQueryUrl: lookup.queryUrl,
          source: lookup.source,
          retrievalDate: lookup.retrievalDate,
          verificationStatus,
          clinicianVerified: false,
          egyptianAuthorizationNote:
            'OpenFDA reflects US FDA labeling; verify local Egyptian Drug Authority (EDA) product registration and pack strength independently.',
        };
      })
    ),
    Promise.all(
      (raw.diagnosisConcepts || []).slice(0, 6).map(async (diag, idx): Promise<Icd10Suggestion> => {
        const reg = await searchIcd10Registry(diag.clinicalTerm, 3);
        const topMatch = reg.matches[0];
        return {
          id: `icd_${idx}_${crypto.randomUUID().slice(0, 6)}`,
          code: topMatch ? topMatch.code : 'UNMAPPED',
          description: topMatch
            ? topMatch.description
            : `${diag.clinicalTerm} (No exact NLM ICD-10-CM match — manual lookup required)`,
          diagnosisStatus: diag.diagnosisStatus === 'confirmed' ? 'confirmed' : 'suspected',
          insufficientDocumentation: Boolean(diag.insufficientDocumentation) || !topMatch,
          documentationGapNote:
            diag.documentationGapNote ||
            (!topMatch ? 'Terminology search returned no direct code; search manually.' : ''),
          codingSystemVersion: reg.codingSystemVersion,
          dataSource: reg.source,
          validatedAgainstRegistry: Boolean(topMatch),
          clinicianConfirmed: false,
          rationale: diag.rationale || '',
        };
      })
    ),
    searchPubMedEvidence(raw.pubmedSearchQuery || ''),
  ]);

  // If PubMed returned citations, generate a concise bilingual evidence interpretation clearly labeled as AI interpretation
  if (pubmed.status === 'loaded' && pubmed.citations.length > 0) {
    try {
      const interp = await generateStructuredJson<{
        aiInterpretationEn: string;
        aiInterpretationAr: string;
      }>({
        systemInstruction:
          'Summarize the clinical relevance of the retrieved PubMed citations in 2 concise sentences ONLY based on the titles and abstracts provided. Explicitly frame this as supporting literature interpretation requiring clinical judgment. Do not invent citations or facts outside the abstracts.',
        prompt: JSON.stringify({
          assessment: raw.soapSummary.assessment,
          citations: pubmed.citations.slice(0, 4).map((c) => ({
            pmid: c.pmid,
            title: c.title,
            journal: c.journal,
            year: c.pubYear,
            abstract: c.abstractText.slice(0, 450),
          })),
        }),
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            aiInterpretationEn: { type: Type.STRING },
            aiInterpretationAr: { type: Type.STRING },
          },
          required: ['aiInterpretationEn', 'aiInterpretationAr'],
        },
        preferredProvider,
        timeoutMs: 5500,
        maxTokensOverride: 450,
      });
      pubmed.aiInterpretationEn = interp.data.aiInterpretationEn;
      pubmed.aiInterpretationAr = interp.data.aiInterpretationAr;
    } catch {
      pubmed.aiInterpretationEn =
        'Retrieved PubMed citations are ready for direct clinician review.';
      pubmed.aiInterpretationAr =
        'المراجع المسترجعة من PubMed جاهزة للمراجعة المباشرة من الطبيب.';
    }
  }

  const structured: StructuredClinicalRecord = {
    specialty: {
      primarySpecialtyEn: raw.specialty?.primarySpecialtyEn || 'General Medicine',
      primarySpecialtyAr: raw.specialty?.primarySpecialtyAr || 'الطب العام',
      secondarySpecialties: raw.specialty?.secondarySpecialties || [],
      confidenceScore:
        typeof raw.specialty?.confidenceScore === 'number'
          ? Math.min(Math.max(raw.specialty.confidenceScore, 0), 1)
          : 0.5,
      isAmbiguous: Boolean(raw.specialty?.isAmbiguous),
      uncertaintyNoteEn: raw.specialty?.uncertaintyNoteEn || '',
      uncertaintyNoteAr: raw.specialty?.uncertaintyNoteAr || '',
      rationaleEn: raw.specialty?.rationaleEn || '',
      rationaleAr: raw.specialty?.rationaleAr || '',
      clinicianOverrideSpecialty: clinicianOverrideSpecialty || '',
    },
    coreFields,
    specialtyFields,
    ambiguousStatements: raw.ambiguousStatements || [],
    missingCriticalFields: (raw.missingCriticalFields || []).filter((item) => {
      if (!intake.encounterWithoutExam) return true;
      return !/physical\s*exam|vital\s*signs|vitals/i.test(item);
    }),
    medications,
    icd10Suggestions,
    soapSummary: raw.soapSummary || {
      subjective: '',
      objective: '',
      assessment: '',
      plan: '',
    },
    analyzedAt: new Date().toISOString(),
    aiProviderUsed: aiResp.providerUsed,
  };

  return { structured, pubmed };
}

export async function runFourPillarAudit(params: {
  encounter: EncounterState;
  preferredProvider?: AiProviderPreference;
}): Promise<AuditCheckResult[]> {
  const { encounter, preferredProvider } = params;
  const { intake, structured, pubmed, identityLock } = encounter;

  // Deterministic Audit 1: Identity Integrity
  const idFindings: string[] = [];
  const idFindingsAr: string[] = [];
  const idEvidence: string[] = [];
  const idEvidenceAr: string[] = [];
  let idStatus: AuditCheckResult['status'] = 'PASS';

  if (!intake.patientName.trim()) {
    idStatus = 'FAIL';
    idFindings.push('Patient full name is missing in intake.');
    idFindingsAr.push('اسم المريض الكامل مفقود في سجل الاستقبال.');
  } else {
    idEvidence.push(`Documented patient name: ${intake.patientName.trim()}`);
    idEvidenceAr.push(`اسم المريض المسجل: ${intake.patientName.trim()}`);
  }
  if (!intake.patientId.trim()) {
    idStatus = 'FAIL';
    idFindings.push('Unique patient ID / MRN is missing in intake.');
    idFindingsAr.push('الرقم التعريفي الموحد للمريض (ID / MRN) مفقود في سجل الاستقبال.');
  } else {
    idEvidence.push(`Documented patient ID: ${intake.patientId.trim()}`);
    idEvidenceAr.push(`الرقم التعريفي المسجل: ${intake.patientId.trim()}`);
  }
  if (!intake.clinicianName.trim()) {
    if (idStatus === 'PASS') idStatus = 'WARNING';
    idFindings.push('Attending/documenting clinician name is blank.');
    idFindingsAr.push('اسم الطبيب المسؤول غير مسجل بعد.');
  }
  if (
    identityLock.locked &&
    (identityLock.confirmedName.trim() !== intake.patientName.trim() ||
      identityLock.confirmedId.trim() !== intake.patientId.trim())
  ) {
    idStatus = 'FAIL';
    idFindings.push(
      'Identity mismatch detected between the locked verification gate and current intake identifiers.'
    );
    idFindingsAr.push(
      'تم رصد عدم تطابق بين بيانات بوابة قفل الهوية وبيانات الاستقبال الحالية.'
    );
  } else if (identityLock.locked) {
    idEvidence.push('Name/ID Lock Judge Gate confirmed and matched.');
    idEvidenceAr.push('تم تأكيد وقفل الاسم والرقم التعريفي بنجاح في بوابة الاعتماد.');
  } else if (idStatus !== 'FAIL') {
    idEvidence.push(
      'Intake Name and ID are present and consistent; click Lock in the Judge Gate when ready for final sign-off.'
    );
    idEvidenceAr.push(
      'اسم المريض والرقم التعريفي متطابقان؛ اضغط «تأكيد وقفل هوية المريض» في البوابة عند الجاهزية للتوقيع.'
    );
  }

  const audit1: AuditCheckResult = {
    id: 'identity_integrity',
    titleAr: 'التدقيق الأول — سلامة وتطابق هوية المريض',
    titleEn: 'Audit 1 — Identity Integrity',
    status: idStatus,
    findings:
      idFindings.length > 0
        ? idFindings
        : ['Patient name and unique identifier are present and consistent.'],
    findingsAr:
      idFindingsAr.length > 0
        ? idFindingsAr
        : ['اسم المريض والرقم التعريفي موجودان ومتطابقان.'],
    supportingEvidence: idEvidence,
    supportingEvidenceAr: idEvidenceAr,
    recommendedCorrection:
      idStatus === 'PASS'
        ? 'Identity verified.'
        : 'Enter complete patient name and unique ID in intake and confirm consistency in the Judge Gate.',
    recommendedCorrectionAr:
      idStatus === 'PASS'
        ? 'تم التحقق من هوية المريض.'
        : 'أدخل اسم المريض الكامل والرقم التعريفي في الاستقبال وأكد التطابق في بوابة القفل.',
    clinicianActionRequired:
      idStatus === 'PASS'
        ? identityLock.locked
          ? 'No further action needed.'
          : 'Lock identity in the Judge Gate below before signing.'
        : 'Confirm patient Name and ID match the intended patient.',
    clinicianActionRequiredAr:
      idStatus === 'PASS'
        ? identityLock.locked
          ? 'لا يلزم إجراء إضافي.'
          : 'اقفل هوية المريض في البوابة أدناه قبل التوقيع.'
        : 'تأكد من مطابقة اسم المريض ورقمه التعريفي للمريض المقصود.',
  };

  const audit4 = computeEvidenceCodingAudit(structured, pubmed);

  // AI + Clinical Rules for Audit 2 (Completeness) and Audit 3 (Consistency & Safety)
  if (!structured) {
    return [
      audit1,
      {
        id: 'clinical_completeness',
        titleAr: 'التدقيق الثاني — اكتمال التوثيق السريري',
        titleEn: 'Audit 2 — Clinical Completeness',
        status: 'FAIL',
        findings: ['Structured clinical analysis has not been run yet.'],
        findingsAr: ['لم يتم تشغيل التحليل السريري المنظم بعد.'],
        supportingEvidence: [],
        supportingEvidenceAr: [],
        recommendedCorrection: 'Run "Analyze & Structure Clinical Information" in Tab 1.',
        recommendedCorrectionAr: 'اضغط «تحليل وتنظيم المعلومات السريرية» في التبويب الأول.',
        clinicianActionRequired: 'Return to Tab 1 and analyze clinical notes.',
        clinicianActionRequiredAr: 'ارجع إلى التبويب الأول وشغّل تحليل الملاحظات.',
      },
      {
        id: 'clinical_consistency_safety',
        titleAr: 'التدقيق الثالث — الاتساق السريري وسلامة المريض',
        titleEn: 'Audit 3 — Clinical Consistency & Safety',
        status: 'FAIL',
        findings: ['Clinical safety evaluation requires structured encounter data.'],
        findingsAr: ['يتطلب تقييم السلامة السريرية وجود بيانات منظمة للحالة.'],
        supportingEvidence: [],
        supportingEvidenceAr: [],
        recommendedCorrection: 'Complete intake analysis before safety validation.',
        recommendedCorrectionAr: 'أكمل تحليل الاستقبال قبل فحص السلامة.',
        clinicianActionRequired: 'Analyze encounter in Tab 1 first.',
        clinicianActionRequiredAr: 'حلل الحالة في التبويب الأول أولاً.',
      },
      audit4,
    ];
  }

  const safetyContext = buildRedactedContext(intake, true);
  const aiAuditResp = await generateStructuredJson<{
    completeness: {
      status: AuditStatus;
      findings: string[];
      findingsAr: string[];
      supportingEvidence: string[];
      supportingEvidenceAr: string[];
      recommendedCorrection: string;
      recommendedCorrectionAr: string;
      clinicianActionRequired: string;
      clinicianActionRequiredAr: string;
    };
    consistencyAndSafety: {
      status: AuditStatus;
      findings: string[];
      findingsAr: string[];
      supportingEvidence: string[];
      supportingEvidenceAr: string[];
      recommendedCorrection: string;
      recommendedCorrectionAr: string;
      clinicianActionRequired: string;
      clinicianActionRequiredAr: string;
    };
  }>({
    systemInstruction: `You are a clinical safety auditor evaluating structured medical documentation, fluent in Egyptian Arabic dialect (العامية المصرية), MSA, and English clinical prose.

${EGYPTIAN_CLINICAL_GLOSSARY_PROMPT}

Evaluate ONLY based on provided data (zero fabrication). Provide every field in BOTH clear English and clear patient/clinician-friendly Arabic (Egyptian-aligned clinical Arabic for *Ar fields).
1. Audit 2 (Clinical Completeness):
   - Physical examination and vital signs are OPTIONAL across clinical encounters (e.g., telemedicine, follow-up visits, medication/lab reviews, consultations, or when marked optional).
   - NEVER return FAIL merely because physical examination or vital signs were not performed or not recorded, nor for incomplete historical details (such as missing exact strength/frequency of patient-reported prior medications) when the encounter has a documented clinical complaint/context and assessment or plan.
   - Reserve FAIL strictly for empty or clinically unusable records where BOTH the reason for encounter/clinical narrative AND the assessment/plan are completely absent.
   - Use WARNING (overridable by clinician) when helpful clinical details are incomplete (such as missing current medication dosages, frequencies, or follow-up timing).
   - Use PASS when the core encounter narrative and clinical assessment or plan are documented, even without physical examination or vital signs. Do NOT penalize for clinically irrelevant specialty fields.
2. Audit 3 (Clinical Consistency & Safety): Check for contradictions between symptoms, exam, diagnosis, and plan; medication dose/route/frequency omissions; documented allergies (including Egyptian phrasing like "حساسية من البنسلين" conflicting with Augmentin/Amoxicillin, or NSAID intolerance with Brufen/Cataflam) conflicting with prescribed/listed drugs; OpenFDA warnings/contraindications; unsupported diagnostic conclusions; and urgent Egyptian Arabic or English clinical red flags (e.g. "وجع في الصدر بيسمع في الكتف الشمال", "نهجان وهو نايم", "تقل في اللسان"). Do NOT treat omitted physical examination or vital signs alone as a safety FAIL. Use FAIL for severe safety contradictions or allergy/red-flag conflicts, WARNING for moderate gaps/incomplete dosing, PASS only when safe and consistent.`,
    prompt: JSON.stringify({
      redactedIntake: safetyContext,
      soapSummary: structured.soapSummary,
      missingCriticalFields: structured.missingCriticalFields,
      ambiguousStatements: structured.ambiguousStatements,
      medications: structured.medications.map((m) => ({
        originalEntry: m.originalEntry,
        dose: m.enteredDoseOrRegimen,
        inn: m.innGenericName,
        warnings: m.regulatoryInfo.warnings,
        contraindications: m.regulatoryInfo.contraindications,
        interactions: m.regulatoryInfo.drugInteractions,
      })),
    }),
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        completeness: {
          type: Type.OBJECT,
          properties: {
            status: { type: Type.STRING },
            findings: { type: Type.ARRAY, items: { type: Type.STRING } },
            findingsAr: { type: Type.ARRAY, items: { type: Type.STRING } },
            supportingEvidence: { type: Type.ARRAY, items: { type: Type.STRING } },
            supportingEvidenceAr: { type: Type.ARRAY, items: { type: Type.STRING } },
            recommendedCorrection: { type: Type.STRING },
            recommendedCorrectionAr: { type: Type.STRING },
            clinicianActionRequired: { type: Type.STRING },
            clinicianActionRequiredAr: { type: Type.STRING },
          },
          required: [
            'status',
            'findings',
            'findingsAr',
            'supportingEvidence',
            'supportingEvidenceAr',
            'recommendedCorrection',
            'recommendedCorrectionAr',
            'clinicianActionRequired',
            'clinicianActionRequiredAr',
          ],
        },
        consistencyAndSafety: {
          type: Type.OBJECT,
          properties: {
            status: { type: Type.STRING },
            findings: { type: Type.ARRAY, items: { type: Type.STRING } },
            findingsAr: { type: Type.ARRAY, items: { type: Type.STRING } },
            supportingEvidence: { type: Type.ARRAY, items: { type: Type.STRING } },
            supportingEvidenceAr: { type: Type.ARRAY, items: { type: Type.STRING } },
            recommendedCorrection: { type: Type.STRING },
            recommendedCorrectionAr: { type: Type.STRING },
            clinicianActionRequired: { type: Type.STRING },
            clinicianActionRequiredAr: { type: Type.STRING },
          },
          required: [
            'status',
            'findings',
            'findingsAr',
            'supportingEvidence',
            'supportingEvidenceAr',
            'recommendedCorrection',
            'recommendedCorrectionAr',
            'clinicianActionRequired',
            'clinicianActionRequiredAr',
          ],
        },
      },
      required: ['completeness', 'consistencyAndSafety'],
    },
    preferredProvider,
    validateOutput: (data) => validateAuditOutput(data),
  });

  const normStatus = (s: string): AuditStatus =>
    s === 'PASS' || s === 'WARNING' || s === 'FAIL' ? s : 'WARNING';

  const isOptionalExamOrVitalsFinding = (msg: string): boolean =>
    /physical\s*exam|clinical\s*exam|objective\s*exam|vital\s*signs|vitals|فحص\s*سريري|علامات\s*حيوية|الفحص\s*البدني|examination\s*(not\s*performed|missing|omitted|unrecorded|not\s*recorded|absent)/i.test(
      msg
    );

  const hasSubstantiveClinicalContent = Boolean(
    intake.chiefComplaint.trim() ||
      intake.rawNotes.trim() ||
      structured.soapSummary.subjective.trim() ||
      structured.soapSummary.assessment.trim() ||
      structured.soapSummary.plan.trim()
  );

  const rawCompletenessFindings = aiAuditResp.data.completeness.findings || [];
  const rawCompletenessFindingsAr = aiAuditResp.data.completeness.findingsAr || [];
  const filteredCompletenessFindings = rawCompletenessFindings.filter(
    (f) => !isOptionalExamOrVitalsFinding(f)
  );
  const filteredCompletenessFindingsAr = rawCompletenessFindingsAr.filter(
    (f) => !isOptionalExamOrVitalsFinding(f)
  );
  const hadExamOrVitalsNote =
    filteredCompletenessFindings.length < rawCompletenessFindings.length ||
    filteredCompletenessFindingsAr.length < rawCompletenessFindingsAr.length;

  let audit2Status = normStatus(aiAuditResp.data.completeness.status);
  const completenessEvidence = [...(aiAuditResp.data.completeness.supportingEvidence || [])];
  const completenessEvidenceAr = [...(aiAuditResp.data.completeness.supportingEvidenceAr || [])];
  if (hadExamOrVitalsNote || intake.encounterWithoutExam) {
    completenessEvidence.push(
      'Physical examination and vital signs are optional for this encounter type.'
    );
    completenessEvidenceAr.push(
      'الفحص السريري والعلامات الحيوية اختياريان لهذا النوع من الزيارات.'
    );
  }

  let finalCompletenessFindings = filteredCompletenessFindings;
  let finalCompletenessFindingsAr = filteredCompletenessFindingsAr;
  if (hasSubstantiveClinicalContent) {
    if (filteredCompletenessFindings.length === 0) {
      audit2Status = 'PASS';
      finalCompletenessFindings = [
        'Core clinical documentation is present; physical examination and vital signs are treated as optional.',
      ];
      finalCompletenessFindingsAr = [
        'التوثيق السريري الأساسي مكتمل؛ ويُعامل الفحص السريري والعلامات الحيوية كحقول اختيارية.',
      ];
    } else if (audit2Status === 'FAIL') {
      audit2Status = 'WARNING';
    }
  }

  const audit2: AuditCheckResult = {
    id: 'clinical_completeness',
    titleAr: 'التدقيق الثاني — اكتمال التوثيق السريري',
    titleEn: 'Audit 2 — Clinical Completeness',
    status: audit2Status,
    findings: finalCompletenessFindings,
    findingsAr:
      finalCompletenessFindingsAr.length > 0
        ? finalCompletenessFindingsAr
        : finalCompletenessFindings,
    supportingEvidence: completenessEvidence,
    supportingEvidenceAr:
      completenessEvidenceAr.length > 0 ? completenessEvidenceAr : completenessEvidence,
    recommendedCorrection:
      audit2Status === 'PASS'
        ? 'Core clinical documentation satisfies completeness requirements.'
        : aiAuditResp.data.completeness.recommendedCorrection,
    recommendedCorrectionAr:
      audit2Status === 'PASS'
        ? 'التوثيق السريري الأساسي يستوفي متطلبات الاكتمال.'
        : aiAuditResp.data.completeness.recommendedCorrectionAr ||
          aiAuditResp.data.completeness.recommendedCorrection,
    clinicianActionRequired:
      audit2Status === 'PASS'
        ? 'No further action needed.'
        : aiAuditResp.data.completeness.clinicianActionRequired,
    clinicianActionRequiredAr:
      audit2Status === 'PASS'
        ? 'لا يلزم إجراء إضافي.'
        : aiAuditResp.data.completeness.clinicianActionRequiredAr ||
          aiAuditResp.data.completeness.clinicianActionRequired,
  };

  const audit3: AuditCheckResult = {
    id: 'clinical_consistency_safety',
    titleAr: 'التدقيق الثالث — الاتساق السريري وسلامة المريض',
    titleEn: 'Audit 3 — Clinical Consistency & Safety',
    status: normStatus(aiAuditResp.data.consistencyAndSafety.status),
    findings: aiAuditResp.data.consistencyAndSafety.findings,
    findingsAr:
      aiAuditResp.data.consistencyAndSafety.findingsAr?.length
        ? aiAuditResp.data.consistencyAndSafety.findingsAr
        : aiAuditResp.data.consistencyAndSafety.findings,
    supportingEvidence: aiAuditResp.data.consistencyAndSafety.supportingEvidence,
    supportingEvidenceAr:
      aiAuditResp.data.consistencyAndSafety.supportingEvidenceAr?.length
        ? aiAuditResp.data.consistencyAndSafety.supportingEvidenceAr
        : aiAuditResp.data.consistencyAndSafety.supportingEvidence,
    recommendedCorrection: aiAuditResp.data.consistencyAndSafety.recommendedCorrection,
    recommendedCorrectionAr:
      aiAuditResp.data.consistencyAndSafety.recommendedCorrectionAr ||
      aiAuditResp.data.consistencyAndSafety.recommendedCorrection,
    clinicianActionRequired: aiAuditResp.data.consistencyAndSafety.clinicianActionRequired,
    clinicianActionRequiredAr:
      aiAuditResp.data.consistencyAndSafety.clinicianActionRequiredAr ||
      aiAuditResp.data.consistencyAndSafety.clinicianActionRequired,
  };

  return [audit1, audit2, audit3, audit4];
}

export async function buildBilingualPatientPack(params: {
  encounter: EncounterState;
  isFinalSigned: boolean;
  arabicDialect?: ArabicPackDialect;
  preferredProvider?: AiProviderPreference;
}): Promise<PatientInstructionPack> {
  const {
    encounter,
    isFinalSigned,
    arabicDialect = 'egyptian_colloquial',
    preferredProvider,
  } = params;
  const { structured, intake, signature, encounterId, documentVersion } = encounter;

  if (!structured) {
    throw new Error('Cannot generate patient instruction pack before clinical structuring.');
  }

  const sectionSchema = {
    type: Type.OBJECT,
    properties: {
      conditionSummary: { type: Type.STRING },
      treatmentInstructions: { type: Type.ARRAY, items: { type: Type.STRING } },
      medicationInstructions: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            medicationName: { type: Type.STRING },
            purpose: { type: Type.STRING },
            howToTake: { type: Type.STRING },
            precautions: { type: Type.STRING },
          },
          required: ['medicationName', 'purpose', 'howToTake', 'precautions'],
        },
      },
      lifestyleModifications: { type: Type.ARRAY, items: { type: Type.STRING } },
      dietaryRecommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
      warningSigns: { type: Type.ARRAY, items: { type: Type.STRING } },
      emergencyCareInstructions: { type: Type.STRING },
      followUpSchedule: { type: Type.STRING },
      contactAndReferral: { type: Type.STRING },
    },
    required: [
      'conditionSummary',
      'treatmentInstructions',
      'medicationInstructions',
      'lifestyleModifications',
      'dietaryRecommendations',
      'warningSigns',
      'emergencyCareInstructions',
      'followUpSchedule',
      'contactAndReferral',
    ],
  };

  const arabicStyleRule =
    arabicDialect === 'egyptian_colloquial'
      ? `1. Arabic MUST be written in warm, clear, empathetic Egyptian Arabic dialect (العامية المصرية المبسطة الواضحة) that everyday Egyptian patients immediately understand—e.g. "خد قرص واحد بعد الأكل كل ١٢ ساعة", "لو لا قدر الله حسيت بنهجان جامد أو وجع في الصدر، اطلع على أقرب طوارئ فوراً", "محتاجين نتابع في العيادة بعد أسبوع" — while keeping drug names and safety precautions medically exact.`
      : `1. Arabic must use clear, empathetic, patient-friendly Modern Standard Arabic (العربية الفصحى المبسطة) for maximum medical clarity.`;

  const aiPack = await generateStructuredJson<{
    arabic: PatientInstructionPack['arabic'];
    english: PatientInstructionPack['english'];
  }>({
    systemInstruction: `You are generating a bilingual (Arabic + English) patient instruction pack from a clinician's documented encounter.
CRITICAL SAFETY & EQUIVALENCE RULES:
${arabicStyleRule}
2. Arabic and English versions MUST be 100% clinically equivalent—no instructions present in one language and absent in the other.
3. NEVER add medications, doses, diagnostic claims, or treatments that are NOT present in the approved clinical record. If follow-up or contact info was not documented, explicitly state "${
      arabicDialect === 'egyptian_colloquial'
        ? 'تابع مع عيادتك المعالجة زي ما حددلك الدكتور / Follow up with your treating clinic'
        : 'راجع عيادتك المعالجة كما يحدد الطبيب / Follow up with your treating clinic'
    }" rather than inventing phone numbers or dates.`,
    prompt: JSON.stringify({
      chiefComplaint: intake.chiefComplaint,
      specialty: structured.specialty.primarySpecialtyEn,
      soapSummary: structured.soapSummary,
      confirmedDiagnoses: structured.icd10Suggestions.map((d) => ({
        description: d.description,
        status: d.diagnosisStatus,
      })),
      medications: structured.medications.map((m) => ({
        enteredName: m.originalEntry,
        inn: m.innGenericName,
        dose: m.enteredDoseOrRegimen,
        warnings: m.regulatoryInfo.warnings.slice(0, 1),
      })),
      allergies: intake.allergiesText || 'None documented',
    }),
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        arabic: sectionSchema,
        english: sectionSchema,
      },
      required: ['arabic', 'english'],
    },
    preferredProvider,
    validateOutput: (data) => validatePatientPackOutput(data, encounter),
  });

  const qrPayload = isFinalSigned && signature
    ? JSON.stringify({
        encounterId,
        version: documentVersion,
        signedBy: signature.clinicianName,
        role: signature.clinicianRole,
        signedAt: signature.timestamp,
        integrityHash: signature.integrityHash,
        auditStatus: signature.auditSummaryStatus,
      })
    : JSON.stringify({
        encounterId,
        version: documentVersion,
        status: 'DRAFT_UNVERIFIED_NOT_FOR_PATIENT_DISTRIBUTION',
      });

  return {
    status: isFinalSigned ? 'signed_final' : 'draft_unverified',
    generatedAt: new Date().toISOString(),
    documentVersion,
    encounterId,
    arabicDialect,
    arabic: aiPack.data.arabic,
    english: aiPack.data.english,
    qrVerificationPayload: qrPayload,
    provenanceGuardNote:
      'Generated strictly from documented clinical assessment and verified medication records without unauthorized treatment additions.',
  };
}

export async function generateSyntheticEncounter(
  preferredProvider?: AiProviderPreference,
  dialect: 'egyptian_ar' | 'mixed' = 'egyptian_ar'
): Promise<ClinicalIntakeData> {
  const domains = [
    'Cardiology / Hypertension & Chest Pain',
    'Endocrinology / Uncontrolled Diabetes',
    'Pulmonology / Acute Asthma Exacerbation',
    'Nephrology / Acute Kidney Injury & Dehydration',
    'Neurology / Migraine vs Transient Deficit',
    'Pediatrics / Acute Febrile Illness',
    'Gastroenterology / Upper GI Dyspepsia & NSAID Use',
  ];
  const randomFocus = domains[Math.floor(Math.random() * domains.length)];

  const dialectGuidance =
    dialect === 'egyptian_ar'
      ? `Write chiefComplaint, rawNotes, clinicalObservations, medicationHistoryText, and allergiesText predominantly in authentic Egyptian Arabic dialect (العامية المصرية اليومية في العيادات المصرية) mixed naturally with medical terms/Egyptian brand names (like بنادول، أوجمنتين، كونكور، جلوكوفاج، فنتولين، أنتينال، بروفين). Example tone: "المريض جاي يشتكي من نهجان ودوخة وزغللة بقاله ٣ أيام، بياخد كونكور ٥ الصبح بس ساعات بينسى، وعنده حساسية من البنسلين..."`
      : `Use mixed Arabic (including natural Egyptian Arabic clinical phrasing) and English clinical phrasing as used by clinicians in Egypt, with Egyptian/international brand medications (such as Panadol, Augmentin, Concor, Glucophage, or Ventolin).`;

  const resp = await generateStructuredJson<Omit<ClinicalIntakeData, 'attachments'>>({
    systemInstruction: `Generate a completely fictional, clearly synthetic clinical encounter for software evaluation in an Egyptian clinic (NO real patient data). Vary age, sex, Egyptian/Arabic and international brand medications, vital signs, and include one subtle documentation gap or ambiguity so the clinical audit console has realistic material to inspect. Focus area: ${randomFocus}. ${dialectGuidance}`,
    prompt:
      'Synthesize a realistic outpatient or acute care clinical intake record with unstructured consultation notes suitable for Egyptian clinical documentation testing.',
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        patientName: { type: Type.STRING },
        patientId: { type: Type.STRING },
        ageOrDob: { type: Type.STRING },
        sex: { type: Type.STRING },
        encounterDate: { type: Type.STRING },
        clinicianName: { type: Type.STRING },
        chiefComplaint: { type: Type.STRING },
        rawNotes: { type: Type.STRING },
        clinicalObservations: { type: Type.STRING },
        vitalsText: { type: Type.STRING },
        labResultsText: { type: Type.STRING },
        medicationHistoryText: { type: Type.STRING },
        allergiesText: { type: Type.STRING },
      },
      required: [
        'patientName',
        'patientId',
        'ageOrDob',
        'sex',
        'encounterDate',
        'clinicianName',
        'chiefComplaint',
        'rawNotes',
        'clinicalObservations',
        'vitalsText',
        'labResultsText',
        'medicationHistoryText',
        'allergiesText',
      ],
    },
    preferredProvider,
  });

  return {
    ...resp.data,
    patientEmail: '',
    encounterDate: new Date().toISOString().slice(0, 10),
    attachments: [],
  };
}
