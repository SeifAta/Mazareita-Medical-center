import type { ClinicalIntakeData, EncounterState } from '../types/clinical.ts';

export function createBlankIntake(): ClinicalIntakeData {
  return {
    patientName: '',
    patientId: '',
    patientEmail: '',
    ageOrDob: '',
    sex: '',
    encounterDate: new Date().toISOString().slice(0, 10),
    clinicianName: '',
    chiefComplaint: '',
    rawNotes: '',
    soapInput: {
      subjective: '',
      objective: '',
      assessment: '',
      plan: '',
    },
    clinicalObservations: '',
    vitalsText: '',
    labResultsText: '',
    medicationHistoryText: '',
    allergiesText: '',
    encounterWithoutExam: false,
    attachments: [],
    scribe: {
      mode: 'ambient_dialogue',
      dialect: 'ar_eg',
      engine: 'groq',
      criteriaPreset: 'standard_soap_meds_red_flags',
      customCriteriaNotes: '',
      rawTranscript: '',
      detectedLanguage: '',
      durationSeconds: 0,
      segments: [],
      redFlags: [],
    },
  };
}

export function createBlankEncounter(): EncounterState {
  const randomSuffix = Math.random().toString(36).slice(2, 8).toUpperCase();
  return {
    encounterId: `ENC-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomSuffix}`,
    documentVersion: 1,
    isSyntheticDemo: false,
    intake: createBlankIntake(),
    structured: null,
    pubmed: {
      searchQuery: '',
      retrievalDate: '',
      source: 'NCBI PubMed E-utilities (esearch / esummary / efetch)',
      status: 'idle',
      citations: [],
      aiInterpretationEn: '',
      aiInterpretationAr: '',
    },
    audits: [],
    identityLock: {
      locked: false,
      confirmedName: '',
      confirmedId: '',
    },
    signature: null,
    patientPack: null,
    privacy: {
      pdplConsentConfirmed: true,
      legalBasis: 'treatment_care',
      minimizePiiToExternalAi: true,
      retentionMinutes: 120,
      sessionCreatedAt: new Date().toISOString(),
    },
  };
}

export function invalidateSignatureOnMutation(
  encounter: EncounterState,
  reason: string
): EncounterState {
  const wasSigned = Boolean(encounter.signature?.signed);
  return {
    ...encounter,
    documentVersion: encounter.documentVersion + 1,
    signature: wasSigned
      ? {
          ...encounter.signature!,
          signed: false,
          invalidatedReason: reason,
        }
      : encounter.signature,
    patientPack:
      encounter.patientPack && encounter.patientPack.status === 'signed_final'
        ? {
            ...encounter.patientPack,
            status: 'draft_unverified',
          }
        : encounter.patientPack,
  };
}
