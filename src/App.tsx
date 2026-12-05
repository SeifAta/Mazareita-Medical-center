/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { PrivacyModal } from './components/PrivacyModal.tsx';
import { Tab1Intake } from './components/Tab1Intake.tsx';
import { Tab2Audit } from './components/Tab2Audit.tsx';
import { Tab3PatientPack } from './components/Tab3PatientPack.tsx';
import { TopBar, type ActiveTab } from './components/TopBar.tsx';
import {
  analyzeClinicalIntakeApi,
  fetchCapabilities,
  generateSyntheticDemoApi,
  inspectGoogleFormApi,
  logPrivacyEventApi,
  lookupOpenFdaApi,
  previewDraftPatientPackApi,
  runClinicalAuditApi,
  searchPubMedApi,
  signEncounterApi,
  structureScribeTranscriptApi,
  submitGoogleFormApi,
  transcribeScribeAudioApi,
} from './services/apiClient.ts';
import type {
  AiProviderPreference,
  ArabicPackDialect,
  AuditId,
  ClinicalIntakeData,
  ClinicianRole,
  EncounterState,
  GoogleFormSubmissionState,
  Icd10Suggestion,
  MedicationIntelligenceItem,
  PrivacyPolicyState,
  ScribeMetadata,
  UiLanguage,
} from './types/clinical.ts';
import {
  createBlankEncounter,
  invalidateSignatureOnMutation,
} from './utils/encounterFactory.ts';
import { computeEvidenceCodingAudit } from './utils/evidenceAudit.ts';
import {
  buildMappedGoogleFormFields,
  loadActiveGoogleFormTemplate,
  loadSavedEmailEntryKey,
} from './utils/googleFormExport.ts';

export default function App() {
  const [lang, setLang] = useState<UiLanguage>('en');
  const [activeTab, setActiveTab] = useState<ActiveTab>('intake');
  const [role, setRole] = useState<ClinicianRole>('attending');
  const preferredProvider: AiProviderPreference = 'gemini';
  const [geminiTtsConfigured, setGeminiTtsConfigured] = useState(false);
  const [groqConfigured, setGroqConfigured] = useState(true);
  const [arabicDialect, setArabicDialect] = useState<ArabicPackDialect>('egyptian_colloquial');

  const [encounter, setEncounter] = useState<EncounterState>(() => createBlankEncounter());
  const [privacyModalOpen, setPrivacyModalOpen] = useState(false);

  const [analyzing, setAnalyzing] = useState(false);
  const [transcribingScribe, setTranscribingScribe] = useState(false);
  const [structuringScribe, setStructuringScribe] = useState(false);
  const [autoExtract, setAutoExtract] = useState(true);
  const [generatingDemo, setGeneratingDemo] = useState(false);
  const [auditing, setAuditing] = useState(false);
  const [batchConfirming, setBatchConfirming] = useState(false);
  const [signing, setSigning] = useState(false);
  const [searchingPubMed, setSearchingPubMed] = useState(false);
  const [generatingDraft, setGeneratingDraft] = useState(false);
  const [googleFormSubmission, setGoogleFormSubmission] =
    useState<GoogleFormSubmissionState>({ status: 'idle' });

  const [intakeError, setIntakeError] = useState('');
  const [scribeError, setScribeError] = useState('');
  const [auditError, setAuditError] = useState('');
  const [packError, setPackError] = useState('');

  const encounterRef = useRef<EncounterState>(encounter);
  encounterRef.current = encounter;
  const lastExtractedNoteKeyRef = useRef<string>('');

  // Keep HTML lang, dir, and title synchronized (English LTR default, Arabic RTL toggleable)
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.title =
      lang === 'ar'
        ? 'مركز المزاريطة الطبي — لوحة التوثيق السريري'
        : 'Mazareita Medical Center — Universal Clinical Documentation Dashboard';
  }, [lang]);

  useEffect(() => {
    fetchCapabilities(role, encounter.intake.clinicianName)
      .then((cap) => {
        setGeminiTtsConfigured(Boolean(cap.providers.geminiTtsConfigured));
        setGroqConfigured(Boolean(cap.providers.groqConfigured));
      })
      .catch(() => {
        // Non-blocking on boot
      });
  }, []);

  const handleNewBlankEncounter = () => {
    lastExtractedNoteKeyRef.current = '';
    setEncounter(createBlankEncounter());
    setGoogleFormSubmission({ status: 'idle' });
    setIntakeError('');
    setScribeError('');
    setAuditError('');
    setPackError('');
    setActiveTab('intake');
  };

  const handleUpdateIntake = (patch: Partial<ClinicalIntakeData>) => {
    setEncounter((prev) => {
      const identityChanged =
        (patch.patientName !== undefined &&
          patch.patientName !== prev.intake.patientName) ||
        (patch.patientId !== undefined && patch.patientId !== prev.intake.patientId);

      const materialChange =
        identityChanged ||
        patch.chiefComplaint !== undefined ||
        patch.rawNotes !== undefined ||
        patch.soapInput !== undefined ||
        patch.clinicalObservations !== undefined ||
        patch.vitalsText !== undefined ||
        patch.labResultsText !== undefined ||
        patch.medicationHistoryText !== undefined ||
        patch.allergiesText !== undefined;

      const base = materialChange
        ? invalidateSignatureOnMutation(
            prev,
            'Material clinical or identity edit detected after signing.'
          )
        : prev;

      return {
        ...base,
        intake: {
          ...base.intake,
          ...patch,
        },
        identityLock: identityChanged
          ? { locked: false, confirmedName: '', confirmedId: '' }
          : base.identityLock,
      };
    });
  };

  const handleApplyEgyptianPatch = (
    patch: Partial<ClinicalIntakeData>,
    appendRawNote?: string
  ) => {
    setEncounter((prev) => {
      const identityChanged =
        (patch.patientName !== undefined &&
          patch.patientName !== prev.intake.patientName) ||
        (patch.patientId !== undefined && patch.patientId !== prev.intake.patientId);

      const base = invalidateSignatureOnMutation(
        prev,
        'Chart updated via Egyptian Arabic voice/text copilot.'
      );
      const nextRawNotes = appendRawNote
        ? [(base.intake.rawNotes || '').trim(), appendRawNote.trim()].filter(Boolean).join('\n')
        : base.intake.rawNotes || '';

      return {
        ...base,
        intake: {
          ...base.intake,
          ...patch,
          rawNotes: nextRawNotes,
        },
        identityLock: identityChanged
          ? { locked: false, confirmedName: '', confirmedId: '' }
          : base.identityLock,
      };
    });
  };

  const handleAnalyze = async (noteKeySnapshot?: string) => {
    const current = encounterRef.current;
    setIntakeError('');
    setAuditError('');
    setAnalyzing(true);
    try {
      const analyzed = await analyzeClinicalIntakeApi({
        encounterId: current.encounterId,
        intake: current.intake,
        privacy: current.privacy,
        preferredProvider,
        clinicianOverrideSpecialty:
          current.structured?.specialty.clinicianOverrideSpecialty,
        role,
        clinicianName: current.intake.clinicianName,
      });

      if (noteKeySnapshot) {
        lastExtractedNoteKeyRef.current = noteKeySnapshot;
      }

      const pickExtracted = (domains: string[]) => {
        const match = analyzed.structured.coreFields.find(
          (f) =>
            domains.includes(f.domain.toLowerCase()) &&
            (f.provenance === 'documented' || f.provenance === 'inferred') &&
            f.value &&
            !/not documented|غير موثق/i.test(f.value)
        );
        return match ? match.value : '';
      };

      const medsSummary = analyzed.structured.medications
        .map((m) =>
          [m.originalEntry, m.enteredDoseOrRegimen].filter(Boolean).join(' ')
        )
        .join('; ');

      const updatedEncounter: EncounterState = {
        ...invalidateSignatureOnMutation(
          encounterRef.current,
          'Re-analyzed encounter documentation.'
        ),
        intake: {
          ...encounterRef.current.intake,
          chiefComplaint:
            (encounterRef.current.intake.chiefComplaint || '').trim() ||
            pickExtracted(['chief_complaint']),
          vitalsText:
            (encounterRef.current.intake.vitalsText || '').trim() ||
            pickExtracted(['vital_signs', 'vitals']),
          allergiesText:
            (encounterRef.current.intake.allergiesText || '').trim() ||
            pickExtracted(['allergies']),
          labResultsText:
            (encounterRef.current.intake.labResultsText || '').trim() ||
            pickExtracted(['investigations', 'labs']),
          clinicalObservations:
            (encounterRef.current.intake.clinicalObservations || '').trim() ||
            pickExtracted(['physical_exam']),
          medicationHistoryText:
            (encounterRef.current.intake.medicationHistoryText || '').trim() ||
            medsSummary ||
            pickExtracted(['medications', 'medication_orders']),
        },
        structured: analyzed.structured,
        pubmed: analyzed.pubmed,
      };
      setEncounter(updatedEncounter);
      setAnalyzing(false);

      // Run 4-pillar audit in the background so Tab 1 renders structured results immediately
      setAuditing(true);
      void runClinicalAuditApi({
        encounter: updatedEncounter,
        preferredProvider,
        role,
        clinicianName: updatedEncounter.intake.clinicianName,
      })
        .then((auditRes) => {
          setEncounter((curr) =>
            curr.encounterId === updatedEncounter.encounterId
              ? { ...curr, audits: auditRes.audits }
              : curr
          );
        })
        .catch(() => {
          // Audit can also be triggered explicitly inside Tab 2
        })
        .finally(() => {
          setAuditing(false);
        });
    } catch (err) {
      setIntakeError(err instanceof Error ? err.message : 'Clinical analysis failed.');
      setAnalyzing(false);
    }
  };

  // Automatically extract findings after clinician finishes typing or pasting a SOAP / raw note
  const soapNoteComposite = [
    encounter.intake.soapInput?.subjective || '',
    encounter.intake.soapInput?.objective || '',
    encounter.intake.soapInput?.assessment || '',
    encounter.intake.soapInput?.plan || '',
    encounter.intake.rawNotes || '',
  ]
    .join('\n')
    .trim();

  useEffect(() => {
    if (!autoExtract || analyzing || transcribingScribe || structuringScribe) return;
    if (soapNoteComposite.length < 25) return;
    if (soapNoteComposite === lastExtractedNoteKeyRef.current) return;

    const timer = setTimeout(() => {
      void handleAnalyze(soapNoteComposite);
    }, 1500);

    return () => clearTimeout(timer);
  }, [autoExtract, analyzing, transcribingScribe, structuringScribe, soapNoteComposite]);

  const handleUpdateScribe = (patch: Partial<ScribeMetadata>) => {
    setEncounter((prev) => {
      const currentScribe: ScribeMetadata = prev.intake.scribe || {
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
      };
      return {
        ...prev,
        intake: {
          ...prev.intake,
          scribe: {
            ...currentScribe,
            ...patch,
          },
        },
      };
    });
  };

  const runScribeStructuring = async (transcriptText: string, overrides?: Partial<ScribeMetadata>) => {
    const current = encounterRef.current;
    const activeScribe: ScribeMetadata = {
      ...(current.intake.scribe || {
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
      }),
      ...overrides,
      rawTranscript: transcriptText,
    };

    setScribeError('');
    setIntakeError('');
    setStructuringScribe(true);
    try {
      const res = await structureScribeTranscriptApi({
        encounterId: current.encounterId,
        rawTranscript: transcriptText,
        mode: activeScribe.mode,
        customCriteriaNotes: activeScribe.customCriteriaNotes,
        intake: current.intake,
        privacy: current.privacy,
        preferredProvider,
        clinicianOverrideSpecialty:
          current.structured?.specialty.clinicianOverrideSpecialty,
        role,
        clinicianName: current.intake.clinicianName,
      });

      // Prevent duplicate auto-extract cycle on the formatted SOAP note we just produced
      lastExtractedNoteKeyRef.current = res.formattedSoapNote;

      const updatedEncounter: EncounterState = {
        ...invalidateSignatureOnMutation(
          encounterRef.current,
          'Updated clinical note from Medical Scribe transcript.'
        ),
        intake: {
          ...encounterRef.current.intake,
          chiefComplaint:
            (encounterRef.current.intake.chiefComplaint || '').trim() || res.chiefComplaint,
          vitalsText: (encounterRef.current.intake.vitalsText || '').trim() || res.vitalsText,
          clinicalObservations:
            (encounterRef.current.intake.clinicalObservations || '').trim() ||
            res.clinicalObservations,
          labResultsText:
            (encounterRef.current.intake.labResultsText || '').trim() || res.labResultsText,
          medicationHistoryText:
            (encounterRef.current.intake.medicationHistoryText || '').trim() ||
            res.medicationHistoryText,
          allergiesText:
            (encounterRef.current.intake.allergiesText || '').trim() || res.allergiesText,
          rawNotes: res.formattedSoapNote,
          scribe: {
            ...activeScribe,
            redFlags: res.redFlags,
          },
        },
        structured: res.structured,
        pubmed: res.pubmed,
      };
      setEncounter(updatedEncounter);
      setStructuringScribe(false);

      setAuditing(true);
      void runClinicalAuditApi({
        encounter: updatedEncounter,
        preferredProvider,
        role,
        clinicianName: updatedEncounter.intake.clinicianName,
      })
        .then((auditRes) => {
          setEncounter((curr) =>
            curr.encounterId === updatedEncounter.encounterId
              ? { ...curr, audits: auditRes.audits }
              : curr
          );
        })
        .catch(() => {
          // Audit can also be run manually in Tab 2
        })
        .finally(() => {
          setAuditing(false);
        });
    } catch (err) {
      setScribeError(
        err instanceof Error ? err.message : 'Failed to structure scribe transcript.'
      );
      setStructuringScribe(false);
    }
  };

  const handleTranscribeAndStructure = async (audioBlob: Blob, filename: string) => {
    const current = encounterRef.current;
    const mode = current.intake.scribe?.mode || 'ambient_dialogue';
    const dialect = current.intake.scribe?.dialect || 'ar_eg';
    const engine = current.intake.scribe?.engine || 'groq';

    setScribeError('');
    setIntakeError('');
    setTranscribingScribe(true);

    try {
      const transcribed = await transcribeScribeAudioApi({
        audioBlob,
        filename,
        mode,
        dialect,
        engine,
        encounterId: current.encounterId,
        role,
        clinicianName: current.intake.clinicianName,
      });

      const scribePatch: Partial<ScribeMetadata> = {
        rawTranscript: transcribed.rawTranscript,
        detectedLanguage: transcribed.detectedLanguage,
        durationSeconds: transcribed.durationSeconds,
        segments: transcribed.segments,
        modelUsed: transcribed.modelUsed,
        transcribedAt: transcribed.transcribedAt,
      };
      handleUpdateScribe(scribePatch);
      setTranscribingScribe(false);

      await runScribeStructuring(transcribed.rawTranscript, scribePatch);
    } catch (err) {
      setTranscribingScribe(false);
      setScribeError(
        err instanceof Error ? err.message : 'Audio transcription failed.'
      );
    }
  };

  const handleGenerateSyntheticDemo = async () => {
    setIntakeError('');
    setGeneratingDemo(true);
    try {
      const res = await generateSyntheticDemoApi({
        preferredProvider,
        dialect: 'egyptian_ar',
        role,
        clinicianName: encounter.intake.clinicianName,
      });
      const blank = createBlankEncounter();
      setEncounter({
        ...blank,
        isSyntheticDemo: true,
        intake: {
          ...blank.intake,
          ...res.intake,
          soapInput: {
            ...blank.intake.soapInput!,
            ...(res.intake?.soapInput || {}),
          },
          scribe: {
            ...blank.intake.scribe!,
            ...(res.intake?.scribe || {}),
          },
        },
      });
    } catch (err) {
      setIntakeError(
        err instanceof Error ? err.message : 'Failed to generate synthetic demo encounter.'
      );
    } finally {
      setGeneratingDemo(false);
    }
  };

  const handleOverrideSpecialty = (specialtyName: string) => {
    setEncounter((prev) => {
      if (!prev.structured) return prev;
      const base = invalidateSignatureOnMutation(prev, 'Specialty override updated.');
      return {
        ...base,
        structured: {
          ...base.structured!,
          specialty: {
            ...base.structured!.specialty,
            clinicianOverrideSpecialty: specialtyName,
          },
        },
      };
    });
  };

  const handleUpdateSoapField = (
    field: 'subjective' | 'objective' | 'assessment' | 'plan',
    val: string
  ) => {
    setEncounter((prev) => {
      if (!prev.structured) return prev;
      const base = invalidateSignatureOnMutation(prev, `Edited SOAP ${field} section.`);
      return {
        ...base,
        structured: {
          ...base.structured!,
          soapSummary: {
            ...base.structured!.soapSummary,
            [field]: val,
          },
        },
      };
    });
  };

  const handleRunAudit = async (overrideEncounter?: EncounterState) => {
    const target = overrideEncounter || encounter;
    setAuditError('');
    setAuditing(true);
    try {
      const res = await runClinicalAuditApi({
        encounter: target,
        preferredProvider,
        role,
        clinicianName: target.intake.clinicianName,
      });
      setEncounter((prev) => ({ ...prev, audits: res.audits }));
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'Clinical audit failed.');
    } finally {
      setAuditing(false);
    }
  };

  const handleOverrideAudit = (auditId: AuditId, rationale: string) => {
    const clinicianLabel =
      encounter.intake.clinicianName.trim() || 'Attending Clinician';
    const timestamp = new Date().toISOString();

    setEncounter((prev) => ({
      ...prev,
      audits: prev.audits.map((a) =>
        a.id === auditId
          ? {
              ...a,
              override: {
                clinicianName: clinicianLabel,
                clinicianRole: role,
                rationale,
                timestamp,
              },
            }
          : a
      ),
    }));

    void logPrivacyEventApi({
      action: 'AUDIT_WARNING_OVERRIDE',
      encounterRef: encounter.encounterId,
      detail: `Overrode ${auditId} warning with documented rationale.`,
      role,
      clinicianName: clinicianLabel,
    });
  };

  const withUpdatedAudit4 = (nextEncounter: EncounterState): EncounterState => {
    const nextAudit4 = computeEvidenceCodingAudit(
      nextEncounter.structured,
      nextEncounter.pubmed
    );
    const hasAudit4 = nextEncounter.audits.some(
      (a) => a.id === 'evidence_coding_verification'
    );
    return {
      ...nextEncounter,
      audits: hasAudit4
        ? nextEncounter.audits.map((a) =>
            a.id === 'evidence_coding_verification' ? nextAudit4 : a
          )
        : nextEncounter.audits,
    };
  };

  const handleUpdateMedication = (
    medId: string,
    patch: Partial<MedicationIntelligenceItem>
  ) => {
    setEncounter((prev) => {
      if (!prev.structured) return prev;
      const base = invalidateSignatureOnMutation(prev, 'Medication record updated.');
      const nextStructured = {
        ...base.structured!,
        medications: base.structured!.medications.map((m) =>
          m.id === medId ? { ...m, ...patch } : m
        ),
      };
      return withUpdatedAudit4({
        ...base,
        structured: nextStructured,
      });
    });
  };

  const handleUpdateIcd10 = (icdId: string, patch: Partial<Icd10Suggestion>) => {
    setEncounter((prev) => {
      if (!prev.structured) return prev;
      const base = invalidateSignatureOnMutation(prev, 'ICD-10 coding updated.');
      const nextStructured = {
        ...base.structured!,
        icd10Suggestions: base.structured!.icd10Suggestions.map((c) =>
          c.id === icdId ? { ...c, ...patch } : c
        ),
      };
      return withUpdatedAudit4({
        ...base,
        structured: nextStructured,
      });
    });
  };

  const handleAddIcd10 = (item: Icd10Suggestion) => {
    setEncounter((prev) => {
      if (!prev.structured) return prev;
      const base = invalidateSignatureOnMutation(prev, 'Added validated ICD-10 diagnosis.');
      const nextStructured = {
        ...base.structured!,
        icd10Suggestions: [...base.structured!.icd10Suggestions, item],
      };
      return withUpdatedAudit4({
        ...base,
        structured: nextStructured,
      });
    });
  };

  const handleBatchConfirmEvidence = async () => {
    const current = encounterRef.current;
    if (!current.structured) return;

    setAuditError('');
    setBatchConfirming(true);
    try {
      const updatedMeds: MedicationIntelligenceItem[] = await Promise.all(
        current.structured.medications.map(async (med) => {
          let workingMed = med;
          if (workingMed.openFdaCandidates.length === 0) {
            try {
              const res = await lookupOpenFdaApi({
                brandOrTerm: workingMed.brandName || workingMed.originalEntry,
                innCandidate: workingMed.innGenericName,
                encounterId: current.encounterId,
                role,
                clinicianName: current.intake.clinicianName,
              });
              const first = res.candidates[0];
              const distinctGenerics = new Set(
                res.candidates.map((c) => c.genericName.toLowerCase()).filter(Boolean)
              );
              workingMed = {
                ...workingMed,
                openFdaCandidates: res.candidates,
                selectedCandidateSetId: first?.setId,
                openFdaQueryUrl: res.queryUrl,
                source: res.source,
                retrievalDate: res.retrievalDate,
                brandName: workingMed.brandName || first?.brandName || '',
                innGenericName: workingMed.innGenericName || first?.genericName || '',
                activeIngredients: first?.activeIngredients || workingMed.activeIngredients,
                strength: first?.strength || workingMed.strength,
                dosageForm: first?.dosageForm || workingMed.dosageForm,
                route: first?.route || workingMed.route,
                isAmbiguousBrand: distinctGenerics.size > 1,
                regulatoryInfo: first
                  ? {
                      warnings: first.warnings,
                      contraindications: first.contraindications,
                      adverseReactions: first.adverseReactions,
                      drugInteractions: first.drugInteractions,
                      indicationsAndUsage: first.indicationsAndUsage || [],
                    }
                  : workingMed.regulatoryInfo,
                verificationStatus: res.serviceError
                  ? 'service_unavailable'
                  : res.candidates.length === 0
                    ? 'inn_resolved_no_fda_match'
                    : distinctGenerics.size > 1
                      ? 'ambiguous_needs_review'
                      : 'verified_openfda',
              };
            } catch {
              // Keep existing medication status if OpenFDA call fails
            }
          }

          const hasOpenFdaCandidate =
            workingMed.verificationStatus === 'verified_openfda' ||
            Boolean(workingMed.selectedCandidateSetId && workingMed.openFdaCandidates.length > 0);

          return {
            ...workingMed,
            clinicianVerified: hasOpenFdaCandidate ? true : workingMed.clinicianVerified,
          };
        })
      );

      const updatedIcds = current.structured.icd10Suggestions.map((icd) => ({
        ...icd,
        clinicianConfirmed: icd.validatedAgainstRegistry ? true : icd.clinicianConfirmed,
      }));

      setEncounter((prev) => {
        if (!prev.structured) return prev;
        const base = invalidateSignatureOnMutation(
          prev,
          'Confirmed OpenFDA Brand-to-INN mappings and approved validated ICD-10 codes.'
        );
        return withUpdatedAudit4({
          ...base,
          structured: {
            ...base.structured!,
            medications: updatedMeds,
            icd10Suggestions: updatedIcds,
          },
        });
      });

      void logPrivacyEventApi({
        action: 'EVIDENCE_AND_CODING_APPROVED',
        encounterRef: current.encounterId,
        detail: `Confirmed OpenFDA Brand-to-INN (${updatedMeds.filter((m) => m.clinicianVerified).length}/${updatedMeds.length}) and approved validated ICD-10 codes (${updatedIcds.filter((c) => c.clinicianConfirmed).length}/${updatedIcds.length}).`,
        role,
        clinicianName: current.intake.clinicianName,
      });
    } finally {
      setBatchConfirming(false);
    }
  };

  const handleSearchPubMed = async (query: string) => {
    if (!query.trim()) return;
    setSearchingPubMed(true);
    try {
      const bundle = await searchPubMedApi({
        query: query.trim(),
        encounterId: encounter.encounterId,
        role,
        clinicianName: encounter.intake.clinicianName,
      });
      setEncounter((prev) => ({ ...prev, pubmed: bundle }));
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'PubMed search failed.');
    } finally {
      setSearchingPubMed(false);
    }
  };

  const handleLockIdentity = (confirmedName: string, confirmedId: string) => {
    const nextLock = {
      locked: true,
      confirmedName: (confirmedName || '').trim(),
      confirmedId: (confirmedId || '').trim(),
      lockedAt: new Date().toISOString(),
      lockedBy: (encounter.intake.clinicianName || '').trim() || 'Clinician',
    };

    const nextEncounter: EncounterState = {
      ...encounter,
      identityLock: nextLock,
    };
    setEncounter(nextEncounter);

    void logPrivacyEventApi({
      action: 'IDENTITY_LOCK_CONFIRMED',
      encounterRef: encounter.encounterId,
      detail: 'Clinician confirmed Name/ID Judge Gate match.',
      role,
      clinicianName: encounter.intake.clinicianName,
    });

    void handleRunAudit(nextEncounter);
  };

  const handleUnlockIdentity = () => {
    setEncounter((prev) => {
      const base = invalidateSignatureOnMutation(prev, 'Identity lock unlocked.');
      return {
        ...base,
        identityLock: {
          locked: false,
          confirmedName: prev.identityLock.confirmedName,
          confirmedId: prev.identityLock.confirmedId,
        },
      };
    });
  };

  const handleSubmitGoogleForm = async (params: {
    formUrl: string;
    fields: Array<{ key: string; value: string }>;
    patientEmail: string;
    emailEntryKey: string;
    encounterIdOverride?: string;
    clinicianNameOverride?: string;
  }) => {
    setGoogleFormSubmission({ status: 'submitting' });
    try {
      const res = await submitGoogleFormApi({
        formUrl: params.formUrl,
        fields: params.fields,
        patientEmail: params.patientEmail,
        emailEntryKey: params.emailEntryKey,
        encounterId: params.encounterIdOverride || encounterRef.current.encounterId,
        role,
        clinicianName:
          params.clinicianNameOverride || encounterRef.current.intake.clinicianName,
      });
      setGoogleFormSubmission({
        status: 'submitted',
        submittedAt: res.submittedAt,
        formResponseUrl: res.formResponseUrl,
        fieldsSubmitted: res.fieldsSubmitted,
        usedEmailEntryKey: res.usedEmailEntryKey,
        emailFieldStatus: res.emailFieldStatus,
      });
    } catch (err) {
      setGoogleFormSubmission({
        status: 'error',
        errorMessage:
          err instanceof Error ? err.message : 'Google Form auto-submission failed.',
      });
    }
  };

  const handleSignEncounter = async () => {
    setAuditError('');
    setSigning(true);
    try {
      const res = await signEncounterApi({
        encounter,
        arabicDialect,
        preferredProvider,
        role,
        clinicianName: encounter.intake.clinicianName,
      });
      const signedEncounter: EncounterState = {
        ...encounter,
        signature: res.signature,
        patientPack: res.patientPack,
      };
      setEncounter((prev) => ({
        ...prev,
        signature: res.signature,
        patientPack: res.patientPack,
      }));
      setActiveTab('pack');

      // Automatically submit signed Patient Instruction Pack to the configured Google Form
      let template = loadActiveGoogleFormTemplate();
      let emailKey = loadSavedEmailEntryKey();
      try {
        const inspected = await inspectGoogleFormApi({
          formUrl: template.baseUrl,
          role,
          clinicianName: signedEncounter.intake.clinicianName,
        });
        if (!template.isCustom && inspected.fields.length > 0) {
          template = {
            ...template,
            entryKeys: inspected.fields.map((f) => f.entryKey),
          };
        }
        if (!emailKey && inspected.detectedEmailEntryKey) {
          emailKey = inspected.detectedEmailEntryKey;
        } else if (!emailKey && inspected.collectsEmailAddress) {
          emailKey = 'emailAddress';
        }
      } catch {
        // Proceed using local template if schema inspection is unavailable
      }

      const mapped = buildMappedGoogleFormFields(
        template,
        signedEncounter,
        res.patientPack,
        emailKey
      );

      void handleSubmitGoogleForm({
        formUrl: template.baseUrl,
        fields: mapped.map((f) => ({ key: f.key, value: f.value })),
        patientEmail: signedEncounter.intake.patientEmail || '',
        emailEntryKey: emailKey,
        encounterIdOverride: signedEncounter.encounterId,
        clinicianNameOverride: signedEncounter.intake.clinicianName,
      });
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'Encounter signing failed.');
    } finally {
      setSigning(false);
    }
  };

  const handleGenerateDraftPreview = async (dialectOverride?: ArabicPackDialect) => {
    setPackError('');
    setGeneratingDraft(true);
    try {
      const res = await previewDraftPatientPackApi({
        encounter: encounterRef.current,
        arabicDialect: dialectOverride || arabicDialect,
        preferredProvider,
        role,
        clinicianName: encounterRef.current.intake.clinicianName,
      });
      setEncounter((prev) => ({ ...prev, patientPack: res.patientPack }));
    } catch (err) {
      setPackError(err instanceof Error ? err.message : 'Draft generation failed.');
    } finally {
      setGeneratingDraft(false);
    }
  };

  const handleChangeArabicDialect = (nextDialect: ArabicPackDialect) => {
    setArabicDialect(nextDialect);
    if (
      encounterRef.current.structured &&
      encounterRef.current.patientPack &&
      !encounterRef.current.signature?.signed
    ) {
      void handleGenerateDraftPreview(nextDialect);
    }
  };

  const handleUpdatePrivacy = (nextPrivacy: PrivacyPolicyState) => {
    setEncounter((prev) => ({ ...prev, privacy: nextPrivacy }));
  };

  return (
    <div className="clinical-canvas min-h-screen flex flex-col">
      <TopBar
        lang={lang}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onNewBlankEncounter={handleNewBlankEncounter}
        onToggleLanguage={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
        role={role}
        onChangeRole={setRole}
        onOpenPrivacyModal={() => setPrivacyModalOpen(true)}
        encounterId={encounter.encounterId}
        documentVersion={encounter.documentVersion}
        isSigned={Boolean(encounter.signature?.signed)}
      />

      <main className="mx-auto w-full max-w-[1400px] flex-1 px-6 py-5">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          >
            {activeTab === 'intake' && (
              <Tab1Intake
                lang={lang}
                role={role}
                preferredProvider={preferredProvider}
                encounter={encounter}
                analyzing={analyzing}
                transcribingScribe={transcribingScribe}
                structuringScribe={structuringScribe}
                transcribeConfigured={groqConfigured}
                scribeError={scribeError}
                generatingDemo={generatingDemo}
                autoExtract={autoExtract}
                onToggleAutoExtract={setAutoExtract}
                errorMessage={intakeError}
                onUpdateIntake={handleUpdateIntake}
                onApplyEgyptianPatch={handleApplyEgyptianPatch}
                onUpdateScribe={handleUpdateScribe}
                onTranscribeAndStructure={(blob, name) =>
                  void handleTranscribeAndStructure(blob, name)
                }
                onRestructureTranscript={() => {
                  const text = encounterRef.current.intake.scribe?.rawTranscript || '';
                  void runScribeStructuring(text);
                }}
                onAnalyze={() => void handleAnalyze(soapNoteComposite || undefined)}
                onGenerateSyntheticDemo={() => void handleGenerateSyntheticDemo()}
                onResetBlank={handleNewBlankEncounter}
                onOverrideSpecialty={handleOverrideSpecialty}
                onUpdateSoapField={handleUpdateSoapField}
                onGoToAudit={() => setActiveTab('audit')}
              />
            )}

            {activeTab === 'audit' && (
              <Tab2Audit
                lang={lang}
                role={role}
                encounter={encounter}
                auditing={auditing}
                batchConfirming={batchConfirming}
                signing={signing}
                searchingPubMed={searchingPubMed}
                errorMessage={auditError}
                onRunAudit={() => void handleRunAudit()}
                onBatchConfirmEvidence={() => void handleBatchConfirmEvidence()}
                onOverrideAudit={handleOverrideAudit}
                onUpdateMedication={handleUpdateMedication}
                onUpdateIcd10={handleUpdateIcd10}
                onAddIcd10={handleAddIcd10}
                onSearchPubMed={(q) => void handleSearchPubMed(q)}
                onLockIdentity={handleLockIdentity}
                onUnlockIdentity={handleUnlockIdentity}
                onSignEncounter={() => void handleSignEncounter()}
              />
            )}

            {activeTab === 'pack' && (
              <Tab3PatientPack
                lang={lang}
                role={role}
                preferredProvider={preferredProvider}
                encounter={encounter}
                arabicDialect={arabicDialect}
                groqConfigured={groqConfigured}
                geminiTtsConfigured={geminiTtsConfigured}
                onChangeArabicDialect={handleChangeArabicDialect}
                generatingDraft={generatingDraft}
                googleFormSubmission={googleFormSubmission}
                errorMessage={packError}
                onGenerateDraftPreview={() => void handleGenerateDraftPreview()}
                onGoToAudit={() => setActiveTab('audit')}
                onUpdatePatientEmail={(email) =>
                  setEncounter((prev) => ({
                    ...prev,
                    intake: { ...prev.intake, patientEmail: email },
                  }))
                }
                onSubmitGoogleForm={(payload) => void handleSubmitGoogleForm(payload)}
                onGoogleFormExported={(action) => {
                  void logPrivacyEventApi({
                    action:
                      action === 'opened'
                        ? 'GOOGLE_FORM_PREFILL_OPENED'
                        : 'GOOGLE_FORM_PREFILL_COPIED',
                    encounterRef: encounter.encounterId,
                    detail: `Prepared pre-filled Google Form export for v${encounter.documentVersion}.`,
                    role,
                    clinicianName: encounter.intake.clinicianName,
                  });
                }}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      <PrivacyModal
        open={privacyModalOpen}
        onClose={() => setPrivacyModalOpen(false)}
        lang={lang}
        role={role}
        clinicianName={encounter.intake.clinicianName}
        privacy={encounter.privacy}
        onUpdatePrivacy={handleUpdatePrivacy}
        onSessionPurged={handleNewBlankEncounter}
      />
    </div>
  );
}
