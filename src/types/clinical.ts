export type UiLanguage = 'ar' | 'en';

export type ClinicianRole = 'attending' | 'resident' | 'privacy_officer';

export type AiProviderPreference = 'groq' | 'gemini' | 'openai';

export type ProvenanceStatus =
  | 'documented'
  | 'inferred'
  | 'missing'
  | 'needs_verification';

export type AuditStatus = 'PASS' | 'WARNING' | 'FAIL';

export type AuditId =
  | 'identity_integrity'
  | 'clinical_completeness'
  | 'clinical_consistency_safety'
  | 'evidence_coding_verification';

export interface ClinicalFieldItem {
  id: string;
  domain: string;
  labelAr: string;
  labelEn: string;
  value: string;
  provenance: ProvenanceStatus;
  sourceExcerpt?: string;
  verificationNote?: string;
}

export interface AttachmentSummary {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  extractedText: string;
}

export type ScribeRecordingMode = 'ambient_dialogue' | 'dictation';

export type ScribeDialect = 'auto_eg_en' | 'ar_eg' | 'en';

export type ScribeEngine = 'auto' | 'gemini' | 'groq';

export type ScribeCriteriaPreset = 'standard_soap_meds_red_flags';

export interface ScribeTranscriptSegment {
  id: number;
  startSeconds: number;
  endSeconds: number;
  text: string;
}

export interface ScribeMetadata {
  mode: ScribeRecordingMode;
  dialect?: ScribeDialect;
  engine?: ScribeEngine;
  criteriaPreset: ScribeCriteriaPreset;
  customCriteriaNotes: string;
  rawTranscript: string;
  detectedLanguage: string;
  durationSeconds: number;
  segments: ScribeTranscriptSegment[];
  redFlags: string[];
  transcribedAt?: string;
  modelUsed?: string;
}

export interface ClinicalIntakeData {
  patientName: string;
  patientId: string;
  patientEmail: string;
  ageOrDob: string;
  sex: string;
  encounterDate: string;
  clinicianName: string;
  chiefComplaint: string;
  rawNotes: string;
  soapInput?: {
    subjective: string;
    objective: string;
    assessment: string;
    plan: string;
  };
  clinicalObservations: string;
  vitalsText: string;
  labResultsText: string;
  medicationHistoryText: string;
  allergiesText: string;
  encounterWithoutExam?: boolean;
  attachments: AttachmentSummary[];
  scribe?: ScribeMetadata;
}

export interface SpecialtyDetection {
  primarySpecialtyEn: string;
  primarySpecialtyAr: string;
  secondarySpecialties: Array<{ nameEn: string; nameAr: string }>;
  confidenceScore: number;
  isAmbiguous: boolean;
  uncertaintyNoteEn: string;
  uncertaintyNoteAr: string;
  rationaleEn: string;
  rationaleAr: string;
  clinicianOverrideSpecialty: string;
}

export interface OpenFdaCandidate {
  setId: string;
  brandName: string;
  genericName: string;
  activeIngredients: string[];
  route: string;
  dosageForm: string;
  strength: string;
  manufacturer: string;
  effectiveTime: string;
  warnings: string[];
  contraindications: string[];
  adverseReactions: string[];
  drugInteractions: string[];
  indicationsAndUsage: string[];
}

export interface MedicationIntelligenceItem {
  id: string;
  originalEntry: string;
  enteredDoseOrRegimen: string;
  brandName: string;
  innGenericName: string;
  activeIngredients: string[];
  strength: string;
  dosageForm: string;
  route: string;
  isAmbiguousBrand: boolean;
  ambiguousNote: string;
  regulatoryInfo: {
    warnings: string[];
    contraindications: string[];
    adverseReactions: string[];
    drugInteractions: string[];
    indicationsAndUsage: string[];
  };
  openFdaCandidates: OpenFdaCandidate[];
  selectedCandidateSetId?: string;
  openFdaQueryUrl?: string;
  source: string;
  retrievalDate: string;
  verificationStatus:
    | 'verified_openfda'
    | 'ambiguous_needs_review'
    | 'inn_resolved_no_fda_match'
    | 'service_unavailable'
    | 'pending_lookup';
  clinicianVerified: boolean;
  egyptianAuthorizationNote: string;
}

export interface Icd10Suggestion {
  id: string;
  code: string;
  description: string;
  diagnosisStatus: 'confirmed' | 'suspected';
  insufficientDocumentation: boolean;
  documentationGapNote: string;
  codingSystemVersion: string;
  dataSource: string;
  validatedAgainstRegistry: boolean;
  clinicianConfirmed: boolean;
  rationale: string;
}

export interface PubMedCitation {
  pmid: string;
  title: string;
  authors: string[];
  journal: string;
  pubYear: string;
  abstractText: string;
  pubmedUrl: string;
  retrievalDate: string;
  studyTypeHint: string;
}

export interface PubMedEvidenceBundle {
  searchQuery: string;
  retrievalDate: string;
  source: string;
  status: 'loaded' | 'no_results' | 'service_unavailable' | 'idle';
  errorMessage?: string;
  citations: PubMedCitation[];
  aiInterpretationEn: string;
  aiInterpretationAr: string;
}

export interface AuditCheckResult {
  id: AuditId;
  titleAr: string;
  titleEn: string;
  status: AuditStatus;
  findings: string[];
  findingsAr?: string[];
  supportingEvidence: string[];
  supportingEvidenceAr?: string[];
  recommendedCorrection: string;
  recommendedCorrectionAr?: string;
  clinicianActionRequired: string;
  clinicianActionRequiredAr?: string;
  override?: {
    clinicianName: string;
    clinicianRole: ClinicianRole;
    rationale: string;
    timestamp: string;
  };
}

export interface IdentityLockState {
  locked: boolean;
  confirmedName: string;
  confirmedId: string;
  lockedAt?: string;
  lockedBy?: string;
}

export interface EncounterSignature {
  signed: boolean;
  clinicianName: string;
  clinicianRole: ClinicianRole;
  timestamp: string;
  encounterId: string;
  documentVersion: number;
  auditSummaryStatus: AuditStatus;
  integrityHash: string;
  invalidatedReason?: string;
}

export interface BilingualInstructionSection {
  conditionSummary: string;
  treatmentInstructions: string[];
  medicationInstructions: Array<{
    medicationName: string;
    purpose: string;
    howToTake: string;
    precautions: string;
  }>;
  lifestyleModifications: string[];
  dietaryRecommendations: string[];
  warningSigns: string[];
  emergencyCareInstructions: string;
  followUpSchedule: string;
  contactAndReferral: string;
}

export type ArabicPackDialect = 'egyptian_colloquial' | 'msa';

export interface PatientInstructionPack {
  status: 'draft_unverified' | 'signed_final';
  generatedAt: string;
  documentVersion: number;
  encounterId: string;
  arabicDialect?: ArabicPackDialect;
  arabic: BilingualInstructionSection;
  english: BilingualInstructionSection;
  qrVerificationPayload: string;
  provenanceGuardNote: string;
}

export interface StructuredClinicalRecord {
  specialty: SpecialtyDetection;
  coreFields: ClinicalFieldItem[];
  specialtyFields: ClinicalFieldItem[];
  ambiguousStatements: string[];
  missingCriticalFields: string[];
  medications: MedicationIntelligenceItem[];
  icd10Suggestions: Icd10Suggestion[];
  soapSummary: {
    subjective: string;
    objective: string;
    assessment: string;
    plan: string;
  };
  analyzedAt: string;
  aiProviderUsed: string;
}

export interface PrivacyPolicyState {
  pdplConsentConfirmed: boolean;
  legalBasis: 'treatment_care' | 'explicit_consent' | 'emergency_vital_interest';
  minimizePiiToExternalAi: boolean;
  retentionMinutes: number;
  sessionCreatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actorRole: ClinicianRole;
  actorLabel: string;
  action: string;
  encounterRef: string;
  detail: string;
}

export interface GoogleFormSubmissionState {
  status: 'idle' | 'submitting' | 'submitted' | 'error';
  submittedAt?: string;
  formResponseUrl?: string;
  fieldsSubmitted?: number;
  usedEmailEntryKey?: string;
  emailFieldStatus?: 'submitted_dedicated' | 'not_on_form' | 'not_provided';
  errorMessage?: string;
}

export interface EncounterState {
  encounterId: string;
  documentVersion: number;
  isSyntheticDemo: boolean;
  intake: ClinicalIntakeData;
  structured: StructuredClinicalRecord | null;
  pubmed: PubMedEvidenceBundle;
  audits: AuditCheckResult[];
  identityLock: IdentityLockState;
  signature: EncounterSignature | null;
  patientPack: PatientInstructionPack | null;
  privacy: PrivacyPolicyState;
}
