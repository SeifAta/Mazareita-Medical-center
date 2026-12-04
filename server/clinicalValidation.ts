import type {
  AuditStatus,
  ClinicalIntakeData,
  EncounterState,
  PatientInstructionPack,
} from '../src/types/clinical.ts';
import {
  normalizeArabicDigitsToLatin,
  resolveArabicDrugAlias,
} from './egyptianDialect.ts';

export interface ValidationOutcome {
  valid: boolean;
  reason?: string;
}

function collectSourceText(intake: ClinicalIntakeData): string {
  const parts = [
    intake.chiefComplaint || '',
    intake.rawNotes || '',
    intake.clinicalObservations || '',
    intake.vitalsText || '',
    intake.labResultsText || '',
    intake.medicationHistoryText || '',
    intake.allergiesText || '',
    intake.soapInput?.subjective || '',
    intake.soapInput?.objective || '',
    intake.soapInput?.assessment || '',
    intake.soapInput?.plan || '',
    ...(intake.attachments || []).map((a) => a.extractedText || ''),
  ];
  return normalizeArabicDigitsToLatin(parts.join('\n')).toLowerCase();
}

function extractMeasurementNumbers(text: string): string[] {
  const norm = normalizeArabicDigitsToLatin(text);
  const matches = norm.match(/\b\d+(?:\.\d+)?\b/g) || [];
  return Array.from(new Set(matches));
}

function isPlaceholderMissing(val: string): boolean {
  const clean = (val || '').trim();
  if (!clean) return true;
  return /^(not\s*documented|not\s*performed|none|n\/a|غير\s*موثق|لم\s*يُجرَ|لا\s*يوجد)/i.test(
    clean
  );
}

function isTokenGroundedInSource(candidate: string, sourceLower: string): boolean {
  const norm = normalizeArabicDigitsToLatin(candidate).trim().toLowerCase();
  if (!norm || isPlaceholderMissing(norm)) return true;

  // Direct substring match
  if (sourceLower.includes(norm)) return true;

  // Check known Egyptian Arabic <-> Latin drug aliases across source words
  const alias = resolveArabicDrugAlias(norm);
  if (alias) {
    if (
      sourceLower.includes(alias.brandLatin.toLowerCase()) ||
      sourceLower.includes(alias.inn.toLowerCase()) ||
      (alias.usan && sourceLower.includes(alias.usan.toLowerCase()))
    ) {
      return true;
    }
    const sourceWords = sourceLower.split(/\s+/);
    for (const sw of sourceWords) {
      const srcAlias = resolveArabicDrugAlias(sw);
      if (
        srcAlias &&
        (srcAlias.inn.toLowerCase() === alias.inn.toLowerCase() ||
          srcAlias.brandLatin.toLowerCase() === alias.brandLatin.toLowerCase())
      ) {
        return true;
      }
    }
  }

  // Word-level grounding (ignore dosage units/numbers)
  const words = norm
    .split(/[\s,/()-]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !/^(mg|mcg|ml|tab|tabs|caps|prn|bid|tid|qid|daily)$/i.test(w));

  return words.some((w) => sourceLower.includes(w));
}

export interface RawAnalysisValidationShape {
  specialty?: {
    primarySpecialtyEn?: string;
    primarySpecialtyAr?: string;
    confidenceScore?: number;
  };
  coreFields?: Array<{
    domain?: string;
    value?: string;
    provenance?: string;
    verificationNote?: string;
  }>;
  medications?: Array<{
    originalEntry?: string;
    brandName?: string;
    innGenericName?: string;
  }>;
  diagnosisConcepts?: Array<{
    clinicalTerm?: string;
    diagnosisStatus?: string;
  }>;
  ambiguousStatements?: string[];
  soapSummary?: {
    subjective?: string;
    objective?: string;
    assessment?: string;
    plan?: string;
  };
}

/**
 * Validates structured clinical analysis against the source intake to catch
 * empty SOAP sections or fabricated vitals/medications before returning to UI.
 */
export function validateAndSanitizeAnalysisOutput<T extends RawAnalysisValidationShape>(
  data: T,
  intake: ClinicalIntakeData
): ValidationOutcome {
  if (!data || typeof data !== 'object') {
    return { valid: false, reason: 'Analysis output is not a JSON object.' };
  }

  if (!data.specialty?.primarySpecialtyEn?.trim()) {
    return { valid: false, reason: 'Missing primary specialty classification.' };
  }

  const soap = data.soapSummary;
  if (
    !soap ||
    !soap.subjective?.trim() ||
    !soap.objective?.trim() ||
    !soap.assessment?.trim() ||
    !soap.plan?.trim()
  ) {
    return {
      valid: false,
      reason: 'Incomplete SOAP output: subjective, objective, assessment, and plan are required.',
    };
  }

  const sourceLower = collectSourceText(intake);
  const sourceNums = new Set(extractMeasurementNumbers(sourceLower));

  // Filter out completely fabricated medications that have zero grounding in the intake
  if (Array.isArray(data.medications) && data.medications.length > 0) {
    const hasMedicationContext = Boolean(
      intake.medicationHistoryText?.trim() ||
        intake.rawNotes?.trim() ||
        intake.soapInput?.subjective?.trim() ||
        intake.soapInput?.plan?.trim() ||
        intake.attachments?.length
    );

    if (!hasMedicationContext) {
      data.medications = [];
    } else {
      data.medications = data.medications.filter((m) => {
        return (
          isTokenGroundedInSource(m.originalEntry || '', sourceLower) ||
          isTokenGroundedInSource(m.brandName || '', sourceLower) ||
          isTokenGroundedInSource(m.innGenericName || '', sourceLower)
        );
      });
    }
  }

  // Flag ungrounded numeric vital signs in coreFields rather than allowing silent fabrication
  if (Array.isArray(data.coreFields)) {
    for (const field of data.coreFields) {
      const domain = (field.domain || '').toLowerCase();
      if (
        (domain === 'vital_signs' || domain === 'vitals' || domain === 'investigations') &&
        field.provenance === 'documented' &&
        !isPlaceholderMissing(field.value || '')
      ) {
        const claimedNums = extractMeasurementNumbers(field.value || '');
        const ungrounded = claimedNums.filter((n) => !sourceNums.has(n));
        if (ungrounded.length > 0) {
          field.provenance = 'needs_verification';
          field.verificationNote = [
            field.verificationNote,
            `Unverified numeric values (${ungrounded.join(', ')}) not matched directly in intake text.`,
          ]
            .filter(Boolean)
            .join(' ');
        }
      }
    }
  }

  // Ensure diagnosisConcepts contain clinical terms rather than bare ICD codes
  if (Array.isArray(data.diagnosisConcepts)) {
    data.diagnosisConcepts = data.diagnosisConcepts.filter(
      (d) => typeof d.clinicalTerm === 'string' && d.clinicalTerm.trim().length > 1
    );
  }

  return { valid: true };
}

export interface RawAuditValidationShape {
  completeness?: {
    status?: string;
    findings?: string[];
    findingsAr?: string[];
    recommendedCorrection?: string;
    clinicianActionRequired?: string;
  };
  consistencyAndSafety?: {
    status?: string;
    findings?: string[];
    findingsAr?: string[];
    recommendedCorrection?: string;
    clinicianActionRequired?: string;
  };
}

export function validateAuditOutput<T extends RawAuditValidationShape>(data: T): ValidationOutcome {
  if (!data?.completeness || !data?.consistencyAndSafety) {
    return { valid: false, reason: 'Audit output missing completeness or consistencyAndSafety.' };
  }
  const validStatuses = new Set<AuditStatus>(['PASS', 'WARNING', 'FAIL']);
  if (
    !validStatuses.has(data.completeness.status as AuditStatus) ||
    !validStatuses.has(data.consistencyAndSafety.status as AuditStatus)
  ) {
    return { valid: false, reason: 'Invalid audit status value returned.' };
  }
  if (
    !Array.isArray(data.completeness.findings) ||
    data.completeness.findings.length === 0 ||
    !Array.isArray(data.consistencyAndSafety.findings) ||
    data.consistencyAndSafety.findings.length === 0
  ) {
    return { valid: false, reason: 'Audit findings arrays must not be empty.' };
  }
  return { valid: true };
}

export function validatePatientPackOutput(
  data: {
    arabic?: PatientInstructionPack['arabic'];
    english?: PatientInstructionPack['english'];
  },
  encounter: EncounterState
): ValidationOutcome {
  if (!data?.arabic || !data?.english) {
    return { valid: false, reason: 'Patient pack missing Arabic or English section.' };
  }
  if (
    !data.arabic.conditionSummary?.trim() ||
    !data.english.conditionSummary?.trim() ||
    !data.arabic.emergencyCareInstructions?.trim() ||
    !data.english.emergencyCareInstructions?.trim()
  ) {
    return {
      valid: false,
      reason: 'Patient pack missing required conditionSummary or emergencyCareInstructions.',
    };
  }
  if (
    !Array.isArray(data.arabic.warningSigns) ||
    data.arabic.warningSigns.length === 0 ||
    !Array.isArray(data.english.warningSigns) ||
    data.english.warningSigns.length === 0
  ) {
    return { valid: false, reason: 'Patient pack must include bilingual warning signs.' };
  }

  // Prevent fabricated medication instructions when the structured record contains zero medications
  const structuredMeds = encounter.structured?.medications || [];
  if (structuredMeds.length === 0) {
    if ((data.arabic.medicationInstructions || []).length > 0) {
      data.arabic.medicationInstructions = [];
    }
    if ((data.english.medicationInstructions || []).length > 0) {
      data.english.medicationInstructions = [];
    }
  }

  return { valid: true };
}

export interface RawScribeTransformShape {
  chiefComplaint?: string;
  subjective?: string;
  objective?: string;
  assessment?: string;
  plan?: string;
  vitalsText?: string;
  labResultsText?: string;
  medicationHistoryText?: string;
}

export function validateScribeTransformOutput<T extends RawScribeTransformShape>(
  data: T,
  rawTranscript: string,
  intake: ClinicalIntakeData
): ValidationOutcome {
  if (
    !data ||
    !data.subjective?.trim() ||
    !data.objective?.trim() ||
    !data.assessment?.trim() ||
    !data.plan?.trim()
  ) {
    return {
      valid: false,
      reason: 'Scribe SOAP transformation missing subjective, objective, assessment, or plan.',
    };
  }

  const combinedSource = `${rawTranscript}\n${collectSourceText(intake)}`;
  const sourceNums = new Set(extractMeasurementNumbers(combinedSource));

  // Clear hallucinated vitals/labs numbers if not present in transcript or existing intake
  if (data.vitalsText?.trim()) {
    const vitalsNums = extractMeasurementNumbers(data.vitalsText);
    if (vitalsNums.length > 0 && vitalsNums.every((n) => !sourceNums.has(n))) {
      data.vitalsText = '';
    }
  }
  if (data.labResultsText?.trim()) {
    const labNums = extractMeasurementNumbers(data.labResultsText);
    if (labNums.length > 0 && labNums.every((n) => !sourceNums.has(n))) {
      data.labResultsText = '';
    }
  }

  return { valid: true };
}

export function validateDialectRestorationOutput(
  data: { egyptianTranscript?: string; segmentTexts?: string[] },
  originalTranscript: string
): ValidationOutcome {
  const restored = (data?.egyptianTranscript || '').trim();
  const orig = originalTranscript.trim();
  if (!restored) {
    return { valid: false, reason: 'Empty restored transcript.' };
  }
  // Reject severe truncation or wild expansion (anti-hallucination / anti-omission)
  if (orig.length >= 20 && (restored.length < orig.length * 0.35 || restored.length > orig.length * 3.2)) {
    return { valid: false, reason: 'Restored transcript length diverged disproportionately from source.' };
  }
  // Reject fabricated numbers absent from original transcript
  const origNums = new Set(extractMeasurementNumbers(orig));
  const restoredNums = extractMeasurementNumbers(restored);
  const newNums = restoredNums.filter((n) => !origNums.has(n));
  if (newNums.length > 0) {
    return {
      valid: false,
      reason: `Restored transcript introduced ungrounded numbers: ${newNums.join(', ')}`,
    };
  }
  return { valid: true };
}

export function validateEgyptianCopilotOutput(data: {
  replyAr?: string;
  replyEn?: string;
}): ValidationOutcome {
  if (!data?.replyAr?.trim() || !data?.replyEn?.trim()) {
    return { valid: false, reason: 'Copilot response missing replyAr or replyEn.' };
  }
  return { valid: true };
}
