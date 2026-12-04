import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Eye,
  FileCheck2,
  Link2,
  Loader2,
  Mail,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Send,
  Volume2,
  VolumeX,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getUiCopy } from '../i18n/translations.ts';
import { inspectGoogleFormApi, synthesizeVoiceTtsApi } from '../services/apiClient.ts';
import type {
  AiProviderPreference,
  ArabicPackDialect,
  BilingualInstructionSection,
  ClinicianRole,
  EncounterState,
  GoogleFormSubmissionState,
  UiLanguage,
} from '../types/clinical.ts';
import {
  buildGoogleFormPrefillUrl,
  buildMappedGoogleFormFields,
  DEFAULT_GOOGLE_FORM_EMAIL_ENTRY_KEY,
  DEFAULT_GOOGLE_FORM_PREFILL_URL,
  DEFAULT_GOOGLE_FORM_TEMPLATE,
  GOOGLE_FORM_EMAIL_ENTRY_KEY,
  GOOGLE_FORM_STORAGE_KEY,
  isValidEmailAddress,
  loadActiveGoogleFormTemplate,
  loadSavedEmailEntryKey,
  parseGoogleFormTemplateUrl,
  type GoogleFormMappedField,
  type GoogleFormTemplate,
} from '../utils/googleFormExport.ts';

interface Tab3PatientPackProps {
  lang: UiLanguage;
  role: ClinicianRole;
  preferredProvider: AiProviderPreference;
  encounter: EncounterState;
  arabicDialect: ArabicPackDialect;
  groqConfigured: boolean;
  geminiTtsConfigured: boolean;
  onChangeArabicDialect: (dialect: ArabicPackDialect) => void;
  generatingDraft: boolean;
  googleFormSubmission: GoogleFormSubmissionState;
  errorMessage: string;
  onGenerateDraftPreview: () => void;
  onGoToAudit: () => void;
  onUpdatePatientEmail: (email: string) => void;
  onSubmitGoogleForm: (params: {
    formUrl: string;
    fields: Array<{ key: string; value: string }>;
    patientEmail: string;
    emailEntryKey: string;
  }) => void;
  onGoogleFormExported?: (action: 'opened' | 'copied') => void;
}

function InstructionColumn({
  title,
  dir,
  section,
  diagnoses,
  signedTimestamp,
  headerAction,
  labels,
}: {
  title: string;
  dir: 'rtl' | 'ltr';
  section: BilingualInstructionSection;
  diagnoses: Array<{ code: string; description: string; status: string }>;
  signedTimestamp?: string;
  headerAction?: ReactNode;
  labels: {
    section2Title: string;
    condition: string;
    diagnosesLabel: string;
    section3Title: string;
    medications: string;
    treatment: string;
    section4Title: string;
    warnings: string;
    emergency: string;
    lifestyle: string;
    diet: string;
    section5Title: string;
    followUp: string;
    contact: string;
    timestampLabel: string;
  };
}) {
  return (
    <div
      dir={dir}
      className="clinical-surface overflow-hidden rounded-2xl text-sm leading-relaxed text-[#0F2744]"
    >
      {/* Header Band */}
      <div className="clinical-card-header flex flex-wrap items-center justify-between gap-2 px-6 py-4">
        <h3 className="text-base font-bold text-[#0F2744]">{title}</h3>
        {headerAction}
      </div>

      {/* Hairline-separated Body */}
      <div className="space-y-5 p-6">
        {/* Section 2: Condition Explanation & ICD-10 Diagnoses */}
        <div className="space-y-2.5">
          <p className="text-xs font-bold text-[#0F766E]">{labels.section2Title}</p>
          <div>
            <h4 className="text-xs font-bold text-[#0F2744]">{labels.condition}</h4>
            <p className="mt-1 text-sm text-[#334155]">{section.conditionSummary}</p>
          </div>
          {diagnoses.length > 0 && (
            <div className="border-t border-[#0F2744]/8 pt-2.5 text-xs">
              <h4 className="font-bold text-[#0F2744]">{labels.diagnosesLabel}</h4>
              <ul className="mt-1.5 space-y-1 text-[#334155]">
                {diagnoses.map((d, idx) => (
                  <li key={idx} dir="ltr" className={dir === 'rtl' ? 'text-right' : 'text-left'}>
                    <span className="font-mono font-bold text-[#0F766E]">{d.code}</span>{' '}
                    <span>— {d.description}</span>{' '}
                    <span className="text-[#64748B]">({d.status})</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Section 3: Medications & Treatment Instructions */}
        <div className="print-break-inside-avoid space-y-3 border-t border-[#0F2744]/8 pt-5">
          <p className="text-xs font-bold text-[#0F766E]">{labels.section3Title}</p>

          {section.medicationInstructions.length > 0 && (
            <div>
              <h4 className="text-xs font-bold text-[#0F2744]">{labels.medications}</h4>
              <div className="mt-2 space-y-2.5">
                {section.medicationInstructions.map((med, idx) => (
                  <div
                    key={idx}
                    className="rounded-xl border border-[#0F2744]/10 bg-[#F8FAFC]/70 p-3.5 text-xs"
                  >
                    <p className="font-bold text-[#0F766E]" dir="auto">
                      {med.medicationName}
                    </p>
                    <p className="mt-1 text-[#334155]">{med.purpose}</p>
                    <p className="mt-1 font-medium text-[#0F2744]">{med.howToTake}</p>
                    <p className="mt-1 text-[#B45309]">{med.precautions}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {section.treatmentInstructions.length > 0 && (
            <div>
              <h4 className="text-xs font-bold text-[#0F2744]">{labels.treatment}</h4>
              <ul className="mt-1.5 list-disc space-y-1 ps-5 text-xs text-[#334155]">
                {section.treatmentInstructions.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Section 4: Warning Signs, Emergency Care, Lifestyle & Diet (Distinct Alert Block) */}
        <div className="print-break-inside-avoid space-y-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2]/75 p-4 text-xs">
          <p className="text-xs font-bold text-[#DC2626]">{labels.section4Title}</p>

          <div>
            <h4 className="font-bold text-[#DC2626]">{labels.warnings}</h4>
            <ul className="mt-1.5 list-disc space-y-1 ps-5 text-[#0F2744]">
              {section.warningSigns.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
            <p className="mt-2.5 font-bold text-[#DC2626]">{labels.emergency}</p>
            <p className="mt-0.5 text-[#0F2744]">{section.emergencyCareInstructions}</p>
          </div>

          {(section.lifestyleModifications.length > 0 ||
            section.dietaryRecommendations.length > 0) && (
            <div className="grid gap-4 border-t border-[#FECACA] pt-3 sm:grid-cols-2">
              {section.lifestyleModifications.length > 0 && (
                <div>
                  <h4 className="font-bold text-[#0F2744]">{labels.lifestyle}</h4>
                  <ul className="mt-1 list-disc space-y-1 ps-5 text-[#334155]">
                    {section.lifestyleModifications.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              {section.dietaryRecommendations.length > 0 && (
                <div>
                  <h4 className="font-bold text-[#0F2744]">{labels.diet}</h4>
                  <ul className="mt-1 list-disc space-y-1 ps-5 text-[#334155]">
                    {section.dietaryRecommendations.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Section 5: Follow-Up Schedule, Contact & Signed Verification */}
        <div className="space-y-3 border-t border-[#0F2744]/8 pt-5 text-xs">
          <p className="text-xs font-bold text-[#0F766E]">{labels.section5Title}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <h4 className="font-bold text-[#0F2744]">{labels.followUp}</h4>
              <p className="mt-1 text-[#334155]">{section.followUpSchedule}</p>
            </div>
            <div>
              <h4 className="font-bold text-[#0F2744]">{labels.contact}</h4>
              <p className="mt-1 text-[#334155]">{section.contactAndReferral}</p>
            </div>
          </div>
          {signedTimestamp && (
            <p
              className="border-t border-[#0F2744]/8 pt-2.5 font-mono tabular-nums text-[11px] text-[#64748B]"
              dir="ltr"
            >
              {labels.timestampLabel}: {new Date(signedTimestamp).toLocaleString()}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export function Tab3PatientPack({
  lang,
  role,
  preferredProvider,
  encounter,
  arabicDialect,
  groqConfigured,
  geminiTtsConfigured,
  onChangeArabicDialect,
  generatingDraft,
  googleFormSubmission,
  errorMessage,
  onGenerateDraftPreview,
  onGoToAudit,
  onUpdatePatientEmail,
  onSubmitGoogleForm,
  onGoogleFormExported,
}: Tab3PatientPackProps) {
  const t = getUiCopy(lang);
  const { structured, signature, patientPack, intake } = encounter;
  const [ttsLoading, setTtsLoading] = useState(false);
  const [ttsPlaying, setTtsPlaying] = useState(false);
  const [ttsError, setTtsError] = useState('');
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      if (ttsAudioRef.current) {
        ttsAudioRef.current.pause();
        ttsAudioRef.current = null;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const handlePlayArabicPackTts = async () => {
    if (!patientPack) return;
    if (ttsPlaying) {
      if (ttsAudioRef.current) {
        ttsAudioRef.current.pause();
        ttsAudioRef.current = null;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      setTtsPlaying(false);
      return;
    }

    if (ttsAudioRef.current) {
      ttsAudioRef.current.pause();
      ttsAudioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    const ar = patientPack.arabic;
    const medsText = ar.medicationInstructions
      .map((m) => `${m.medicationName}: ${m.howToTake}. ${m.precautions}`)
      .join(' ');
    const warningsText = ar.warningSigns.join('، ');
    const script = [
      ar.conditionSummary,
      medsText ? `الأدوية: ${medsText}` : '',
      warningsText ? `علامات الخطر: ${warningsText}. ${ar.emergencyCareInstructions}` : '',
      ar.followUpSchedule ? `المتابعة: ${ar.followUpSchedule}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    setTtsError('');
    setTtsLoading(true);
    try {
      const tts = await synthesizeVoiceTtsApi({
        text: script,
        styleHint:
          arabicDialect === 'egyptian_colloquial'
            ? 'Speak in warm, clear, reassuring Egyptian Arabic colloquial dialect for the patient.'
            : 'Speak in clear, reassuring Modern Standard Arabic for the patient.',
        preferredProvider,
        encounterId: encounter.encounterId,
        role,
        clinicianName: intake.clinicianName,
      });

      if (tts.fallbackBrowserSpeech || !tts.audioBase64) {
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          const utterance = new SpeechSynthesisUtterance(script);
          utterance.lang = 'ar-EG';
          const voices = window.speechSynthesis.getVoices();
          const arVoice =
            voices.find((v) => /ar-EG/i.test(v.lang)) ||
            voices.find((v) => /^ar/i.test(v.lang));
          if (arVoice) utterance.voice = arVoice;
          utterance.onend = () => setTtsPlaying(false);
          utterance.onerror = () => setTtsPlaying(false);
          setTtsPlaying(true);
          window.speechSynthesis.speak(utterance);
          return;
        }
        throw new Error('Speech synthesis is unavailable in this browser.');
      }

      const audio = new Audio(`data:${tts.mimeType};base64,${tts.audioBase64}`);
      ttsAudioRef.current = audio;
      setTtsPlaying(true);
      audio.onended = () => {
        setTtsPlaying(false);
        ttsAudioRef.current = null;
      };
      audio.onerror = () => {
        setTtsPlaying(false);
        ttsAudioRef.current = null;
      };
      await audio.play();
    } catch (err) {
      setTtsPlaying(false);
      setTtsError(err instanceof Error ? err.message : 'Unable to generate voice audio.');
    } finally {
      setTtsLoading(false);
    }
  };
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [formTemplate, setFormTemplate] = useState<GoogleFormTemplate>(() =>
    loadActiveGoogleFormTemplate()
  );
  const [customFormUrlInput, setCustomFormUrlInput] = useState<string>(() => {
    try {
      return window.localStorage.getItem(GOOGLE_FORM_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [emailEntryKeyInput, setEmailEntryKeyInput] = useState<string>(() =>
    loadSavedEmailEntryKey()
  );
  const [detectedEmailKey, setDetectedEmailKey] = useState<string>(() =>
    formTemplate.entryKeys.includes(DEFAULT_GOOGLE_FORM_EMAIL_ENTRY_KEY)
      ? DEFAULT_GOOGLE_FORM_EMAIL_ENTRY_KEY
      : ''
  );
  const [inspectingForm, setInspectingForm] = useState(false);
  const [customFormError, setCustomFormError] = useState('');
  const [mappedFields, setMappedFields] = useState<GoogleFormMappedField[]>([]);
  const [showFormFields, setShowFormFields] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const effectiveEmailEntryKey = emailEntryKeyInput.trim() || detectedEmailKey;

  useEffect(() => {
    if (patientPack && signature?.signed && patientPack.status === 'signed_final') {
      setMappedFields(
        buildMappedGoogleFormFields(
          formTemplate,
          encounter,
          patientPack,
          effectiveEmailEntryKey
        )
      );
    } else {
      setMappedFields([]);
    }
  }, [
    formTemplate,
    encounter,
    patientPack,
    signature?.signed,
    signature?.integrityHash,
    effectiveEmailEntryKey,
  ]);

  const googleFormPrefillUrl = useMemo(() => {
    if (mappedFields.length === 0) return '';
    return buildGoogleFormPrefillUrl(formTemplate.baseUrl, mappedFields);
  }, [formTemplate.baseUrl, mappedFields]);

  const handleInspectLiveForm = async (urlToInspect: string) => {
    setInspectingForm(true);
    setCustomFormError('');
    try {
      const schema = await inspectGoogleFormApi({
        formUrl: urlToInspect,
        role,
        clinicianName: intake.clinicianName,
      });
      if (schema.fields.length > 0) {
        setFormTemplate((prev) => ({
          ...prev,
          baseUrl: schema.viewformUrl,
          entryKeys: schema.fields.map((f) => f.entryKey),
        }));
      }
      if (schema.detectedEmailEntryKey) {
        setDetectedEmailKey(schema.detectedEmailEntryKey);
      } else if (schema.collectsEmailAddress) {
        setDetectedEmailKey('emailAddress');
      }
    } catch (err) {
      setCustomFormError(err instanceof Error ? err.message : 'Unable to inspect Google Form.');
    } finally {
      setInspectingForm(false);
    }
  };

  const handleApplyCustomForm = () => {
    setCustomFormError('');
    if (!customFormUrlInput.trim()) {
      handleResetDefaultForm();
      return;
    }
    try {
      const parsed = parseGoogleFormTemplateUrl(customFormUrlInput, true);
      setFormTemplate(parsed);
      try {
        window.localStorage.setItem(GOOGLE_FORM_STORAGE_KEY, parsed.rawTemplateUrl);
      } catch {
        // Ignore storage write errors
      }
      void handleInspectLiveForm(parsed.baseUrl);
    } catch (err) {
      setCustomFormError(err instanceof Error ? err.message : 'Invalid Google Form URL.');
    }
  };

  const handleResetDefaultForm = () => {
    setCustomFormError('');
    setCustomFormUrlInput('');
    setFormTemplate(DEFAULT_GOOGLE_FORM_TEMPLATE);
    setDetectedEmailKey(DEFAULT_GOOGLE_FORM_EMAIL_ENTRY_KEY);
    try {
      window.localStorage.removeItem(GOOGLE_FORM_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  };

  useEffect(() => {
    let active = true;
    if (!patientPack?.qrVerificationPayload) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(patientPack.qrVerificationPayload, {
      width: 168,
      margin: 1,
      color: {
        dark: '#0F2744',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });

    return () => {
      active = false;
    };
  }, [patientPack?.qrVerificationPayload]);

  if (!structured) {
    return (
      <div className="clinical-surface rounded-2xl p-10 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#F0FDFA] text-[#0D9488] ring-1 ring-[#0D9488]/20">
          <FileCheck2 className="h-6 w-6" />
        </div>
        <h2 className="mt-3.5 text-lg font-bold tracking-tight text-[#0F2744]">{t.packTabTitle}</h2>
        <p className="mt-1.5 text-sm text-[#475569]">{t.emptyWorkspaceHint}</p>
      </div>
    );
  }

  const isSignedFinal = Boolean(signature?.signed && patientPack?.status === 'signed_final');
  const trimmedPatientEmail = (intake.patientEmail || '').trim();
  const isPatientEmailValid = isValidEmailAddress(trimmedPatientEmail);

  const diagnosisItems = (structured.icd10Suggestions || []).map((c) => ({
    code: c.code,
    description: c.description,
    status: c.diagnosisStatus,
  }));

  return (
    <div className="space-y-5">
      {/* Compact Control Header (Hidden in print) */}
      <section className="no-print clinical-surface rounded-2xl px-6 py-4.5 space-y-4">
        <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[#0F2744]">{t.packTabTitle}</h1>
            <p className="mt-0.5 text-xs text-[#475569]">
              {isSignedFinal
                ? t.packSignedBanner
                : lang === 'ar'
                  ? 'الحزمة النهائية مقفلة حتى إتمام التوقيع السريري في التبويب الثاني.'
                  : 'Final patient-facing handout remains gated until clinician signing in Tab 2.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Arabic Dialect Selector */}
            <div
              role="group"
              aria-label={lang === 'ar' ? 'لهجة تعليمات المريض' : 'Patient Arabic Dialect'}
              className="inline-flex items-center gap-1 rounded-lg border border-[#0F2744]/12 bg-[#F8FAFC] p-1"
            >
              <button
                type="button"
                disabled={generatingDraft}
                onClick={() => onChangeArabicDialect('egyptian_colloquial')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                  arabicDialect === 'egyptian_colloquial'
                    ? 'bg-[#0F2744] text-white shadow-xs'
                    : 'text-[#475569] hover:text-[#0F2744]'
                }`}
              >
                {lang === 'ar' ? 'العامية المصرية المبسطة' : 'Egyptian Colloquial'}
              </button>
              <button
                type="button"
                disabled={generatingDraft}
                onClick={() => onChangeArabicDialect('msa')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                  arabicDialect === 'msa'
                    ? 'bg-[#0F2744] text-white shadow-xs'
                    : 'text-[#475569] hover:text-[#0F2744]'
                }`}
              >
                {lang === 'ar' ? 'العربية الفصحى' : 'Modern Standard (MSA)'}
              </button>
            </div>

            {!isSignedFinal && (
              <>
                <button
                  type="button"
                  onClick={onGenerateDraftPreview}
                  disabled={generatingDraft}
                  className="inline-flex items-center gap-2 rounded-lg border border-[#0F2744]/15 bg-white px-4 py-2 text-xs font-semibold text-[#0F2744] transition-colors hover:bg-[#F8FAFC] cursor-pointer"
                >
                  {generatingDraft ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0D9488]" />
                  ) : (
                    <Eye className="h-3.5 w-3.5 text-[#0D9488]" />
                  )}
                  <span>{t.generateDraftPreviewBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={onGoToAudit}
                  className="rounded-lg bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#1E3A5F] cursor-pointer"
                >
                  {t.navTab2}
                </button>
              </>
            )}

            {isSignedFinal && (
              <>
                <button
                  type="button"
                  disabled={
                    googleFormSubmission.status === 'submitting' ||
                    mappedFields.length === 0 ||
                    !isPatientEmailValid
                  }
                  onClick={() =>
                    onSubmitGoogleForm({
                      formUrl: formTemplate.baseUrl,
                      fields: mappedFields.map((f) => ({ key: f.key, value: f.value })),
                      patientEmail: trimmedPatientEmail,
                      emailEntryKey: effectiveEmailEntryKey,
                    })
                  }
                  className="inline-flex items-center gap-2 rounded-lg bg-[#059669] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#047857] disabled:opacity-60 cursor-pointer"
                >
                  {googleFormSubmission.status === 'submitting' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {googleFormSubmission.status === 'submitting'
                      ? t.submittingGoogleFormBtn
                      : googleFormSubmission.status === 'submitted'
                        ? t.resubmitGoogleFormBtn
                        : t.submitGoogleFormNowBtn}
                  </span>
                </button>

                {googleFormPrefillUrl && (
                  <a
                    href={googleFormPrefillUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => onGoogleFormExported?.('opened')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#059669]/30 bg-[#ECFDF5] px-3.5 py-2 text-xs font-semibold text-[#059669] transition-colors hover:bg-[#D1FAE5] cursor-pointer"
                  >
                    <span>{t.sendToGoogleFormBtn}</span>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}

                {googleFormPrefillUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(googleFormPrefillUrl);
                      setCopiedUrl(true);
                      onGoogleFormExported?.('copied');
                      setTimeout(() => setCopiedUrl(false), 2200);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#0F2744]/15 bg-white px-3.5 py-2 text-xs font-semibold text-[#0F2744] transition-colors hover:bg-[#F8FAFC] cursor-pointer"
                  >
                    {copiedUrl ? (
                      <Check className="h-3.5 w-3.5 text-[#059669]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 text-[#0D9488]" />
                    )}
                    <span>{copiedUrl ? t.copiedGoogleFormUrl : t.copyGoogleFormUrlBtn}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#0F2744] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#1E3A5F] cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5 text-[#5EEAD4]" />
                  <span>{t.printPdfBtn}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Auto-Submission Status Banner */}
        {isSignedFinal && googleFormSubmission.status === 'submitting' && (
          <div className="flex items-center gap-2.5 rounded-xl border border-[#0D9488]/25 bg-[#F0FDFA] px-4 py-2.5 text-xs font-medium text-[#0F766E]">
            <Loader2 className="h-4 w-4 animate-spin shrink-0" />
            <span>{t.submittingGoogleFormBtn}</span>
          </div>
        )}

        {isSignedFinal && googleFormSubmission.status === 'submitted' && (
          <div className="space-y-1.5 rounded-xl border border-[#059669]/25 bg-[#ECFDF5] px-4 py-3 text-xs font-medium text-[#0F2744]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#059669] shrink-0" />
                <span>
                  {lang === 'ar'
                    ? `تم إرسال حزمة التعليمات تلقائياً وتسجيلها في نموذج Google (${googleFormSubmission.fieldsSubmitted || mappedFields.length} حقول)`
                    : `Automatically submitted & recorded in Google Form (${googleFormSubmission.fieldsSubmitted || mappedFields.length} fields)`}
                </span>
              </div>
              {googleFormSubmission.submittedAt && (
                <span className="font-mono tabular-nums text-[11px] text-[#475569]" dir="ltr">
                  {new Date(googleFormSubmission.submittedAt).toLocaleString()}
                </span>
              )}
            </div>

            {googleFormSubmission.emailFieldStatus === 'submitted_dedicated' &&
              googleFormSubmission.usedEmailEntryKey && (
                <p className="text-[11px] font-semibold text-[#059669]">
                  {lang === 'ar'
                    ? `تم إرسال البريد الإلكتروني للمريض في حقله المخصص فقط (${googleFormSubmission.usedEmailEntryKey}).`
                    : `Patient email recorded in its dedicated email-only field (${googleFormSubmission.usedEmailEntryKey}).`}
                </p>
              )}

            {googleFormSubmission.emailFieldStatus === 'not_on_form' && (
              <p className="text-[11px] font-medium text-[#B45309]">
                {lang === 'ar'
                  ? 'تم إرسال الحقول السريرية الخمسة بنجاح. لتسجيل البريد الإلكتروني في حقل مستقل بالنموذج، أضف سؤال «البريد الإلكتروني للمريض» في Google Forms ثم اضغط «تحديث الحقول» وأعد الإرسال.'
                  : 'The 5 clinical fields were submitted. To record Patient Email in its own dedicated column on the form, add a "Patient Email" question in Google Forms, click "Sync Form", and resubmit.'}
              </p>
            )}
          </div>
        )}

        {isSignedFinal && googleFormSubmission.status === 'error' && (
          <div className="flex items-start gap-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#DC2626]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{googleFormSubmission.errorMessage || 'Google Form submission failed.'}</span>
          </div>
        )}

        {/* Dedicated Patient Email (Email Only) & Google Form Entry Mapping */}
        {isSignedFinal && (
          <div className="space-y-3 rounded-xl border border-[#0F2744]/10 bg-[#F8FAFC] p-4">
            <div className="grid gap-3 md:grid-cols-12 items-end">
              <label className="block text-xs md:col-span-6">
                <span className="mb-1.5 flex items-center gap-1.5 font-semibold text-[#334155]">
                  <Mail className="h-3.5 w-3.5 text-[#0D9488]" />
                  <span>
                    {lang === 'ar'
                      ? 'البريد الإلكتروني للمريض (حقل بريد إلكتروني فقط)'
                      : 'Patient Email Address (Dedicated Email-Only Field)'}
                  </span>
                </span>
                <input
                  type="email"
                  dir="ltr"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="patient@example.com"
                  value={intake.patientEmail || ''}
                  onChange={(e) => onUpdatePatientEmail(e.target.value)}
                  className={`clinical-input w-full rounded-lg px-3 py-1.5 font-mono text-xs ${
                    !isPatientEmailValid ? '!border-[#DC2626]' : ''
                  }`}
                />
              </label>

              <label className="block text-xs md:col-span-4">
                <span className="mb-1.5 block font-semibold text-[#334155]">
                  {lang === 'ar'
                    ? 'معرف حقل البريد المستقل في Google Form'
                    : 'Dedicated Google Form Email Entry ID'}
                </span>
                <input
                  type="text"
                  dir="ltr"
                  placeholder={detectedEmailKey || 'entry.123456789 or emailAddress'}
                  value={emailEntryKeyInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEmailEntryKeyInput(val);
                    try {
                      if (val.trim()) {
                        window.localStorage.setItem(GOOGLE_FORM_EMAIL_ENTRY_KEY, val.trim());
                      } else {
                        window.localStorage.removeItem(GOOGLE_FORM_EMAIL_ENTRY_KEY);
                      }
                    } catch {
                      // Ignore storage write errors
                    }
                  }}
                  className="clinical-input w-full rounded-lg px-3 py-1.5 font-mono text-xs"
                />
              </label>

              <div className="md:col-span-2">
                <button
                  type="button"
                  disabled={inspectingForm}
                  onClick={() => void handleInspectLiveForm(formTemplate.baseUrl)}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#0F2744]/15 bg-white px-3 py-1.5 text-xs font-semibold text-[#0F2744] transition-colors hover:border-[#0D9488]/40 hover:bg-[#F0FDFA] hover:text-[#0F766E] cursor-pointer"
                >
                  {inspectingForm ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0D9488]" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5 text-[#0D9488]" />
                  )}
                  <span>{lang === 'ar' ? 'تحديث الحقول' : 'Sync Form'}</span>
                </button>
              </div>
            </div>

            {!isPatientEmailValid && (
              <p className="text-[11px] font-medium text-[#DC2626]">
                {lang === 'ar'
                  ? 'يرجى إدخال بريد إلكتروني صالح فقط (مثال: patient@domain.com) قبل الإرسال.'
                  : 'Please enter a valid email address only (e.g., patient@domain.com) before submitting.'}
              </p>
            )}

            <p className="text-[11px] text-[#64748B]">
              {effectiveEmailEntryKey
                ? lang === 'ar'
                  ? `متصل بحقل البريد المخصص في النموذج: ${effectiveEmailEntryKey}`
                  : `Connected to dedicated email field on form: ${effectiveEmailEntryKey}`
                : lang === 'ar'
                  ? 'يعمل البريد كحقل مستقل مخصص للبريد فقط. إذا كان نموذج Google يحتوي على 5 حقول فقط، أضف سؤال «البريد الإلكتروني للمريض» في Google Forms ثم اضغط «تحديث الحقول».'
                  : 'Dedicated email-only field active. If your Google Form currently has only 5 fields, add a "Patient Email" question in Google Forms and click "Sync Form" so it captures email in its own field.'}
            </p>
          </div>
        )}

        {isSignedFinal && mappedFields.length > 0 && (
          <div className="border-t border-[#0F2744]/8 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowFormFields((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F766E] hover:underline cursor-pointer"
              >
                {showFormFields ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
                <span>{t.customizeFormFieldsBtn}</span>
              </button>

              <span className="text-[11px] font-medium text-[#64748B]">
                {formTemplate.isCustom
                  ? lang === 'ar'
                    ? `نموذج مخصص نشط (${mappedFields.length} حقول)`
                    : `Custom Form Active (${mappedFields.length} fields)`
                  : lang === 'ar'
                    ? `النموذج الافتراضي نشط (${mappedFields.length} حقول)`
                    : `Default Form Active (${mappedFields.length} fields)`}
              </span>
            </div>

            {showFormFields && (
              <div className="mt-3 space-y-4 rounded-xl border border-[#0F2744]/10 bg-[#F8FAFC] p-4">
                {/* Custom Pre-Fill Google Form URL Inserter */}
                <div className="space-y-2 rounded-xl border border-[#0F2744]/10 bg-white p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold text-[#0F2744]">
                      <Link2 className="h-3.5 w-3.5 text-[#0D9488]" />
                      <span>
                        {lang === 'ar'
                          ? 'إدخال رابط نموذج Google المعبأ مسبقاً (اختياري)'
                          : 'Insert Your Pre-Fill Google Form URL (Optional)'}
                      </span>
                    </span>
                    {formTemplate.isCustom && (
                      <button
                        type="button"
                        onClick={handleResetDefaultForm}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F766E] hover:underline cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>
                          {lang === 'ar' ? 'استعادة النموذج الافتراضي' : 'Reset Default Form'}
                        </span>
                      </button>
                    )}
                  </div>

                  <p className="text-[11px] text-[#64748B]">
                    {lang === 'ar'
                      ? 'الصق رابط «الحصول على الرابط المعبأ مسبقاً» من Google Forms ليتم استخراج معرفات الحقول (entry.*) وتعبئتها تلقائياً.'
                      : 'Paste a Google Forms "Get pre-filled link" URL containing entry.* parameters to automatically map and pre-fill your own form.'}
                  </p>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="url"
                      dir="ltr"
                      value={customFormUrlInput}
                      onChange={(e) => setCustomFormUrlInput(e.target.value)}
                      placeholder={DEFAULT_GOOGLE_FORM_PREFILL_URL}
                      className="clinical-input flex-1 min-w-[260px] rounded-lg px-3 py-1.5 font-mono text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={handleApplyCustomForm}
                      className="rounded-lg bg-[#0F2744] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1E3A5F] cursor-pointer"
                    >
                      {lang === 'ar' ? 'اعتماد النموذج' : 'Use This Form'}
                    </button>
                  </div>

                  {customFormError && (
                    <p className="text-[11px] font-medium text-[#DC2626]">{customFormError}</p>
                  )}
                </div>

                {/* Editable Mapped Fields */}
                <div className="grid gap-3 md:grid-cols-2">
                  {mappedFields.map((field, idx) => (
                    <label
                      key={field.key}
                      className={`block text-xs ${
                        idx === mappedFields.length - 1 && mappedFields.length % 2 === 1
                          ? 'md:col-span-2'
                          : ''
                      }`}
                    >
                      <span className="mb-1 block font-semibold text-[#334155]">
                        {lang === 'ar' ? field.labelAr : field.labelEn}
                      </span>
                      {field.isEmailOnly ? (
                        <input
                          type="email"
                          dir="ltr"
                          inputMode="email"
                          autoComplete="email"
                          placeholder="patient@example.com"
                          value={field.value}
                          onChange={(e) => {
                            const nextVal = e.target.value;
                            onUpdatePatientEmail(nextVal);
                            setMappedFields((prev) =>
                              prev.map((item) =>
                                item.key === field.key ? { ...item, value: nextVal } : item
                              )
                            );
                          }}
                          className="clinical-input w-full rounded-lg px-3 py-2 font-mono text-xs"
                        />
                      ) : (
                        <textarea
                          rows={3}
                          dir="auto"
                          value={field.value}
                          onChange={(e) => {
                            const nextVal = e.target.value;
                            setMappedFields((prev) =>
                              prev.map((item) =>
                                item.key === field.key ? { ...item, value: nextVal } : item
                              )
                            );
                          }}
                          className="clinical-input w-full rounded-lg p-2.5 text-xs"
                        />
                      )}
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {!isSignedFinal && (
          <div className="flex items-start gap-2.5 rounded-xl border border-[#F59E0B]/35 bg-[#FFFBEB] p-3.5 text-xs font-semibold text-[#92400E]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" />
            <span>{t.packDraftWarning}</span>
          </div>
        )}

        {errorMessage && (
          <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs font-medium text-[#DC2626]">
            {errorMessage}
          </div>
        )}
      </section>

      {/* Rendered Bilingual Patient Pack (Draft or Signed Final) */}
      {patientPack && (
        <div className="relative space-y-5">
          {/* Section 1: Patient Identity, Encounter ID, Signature & QR Verification */}
          <section className="clinical-surface overflow-hidden rounded-2xl">
            <div className="clinical-card-header flex flex-wrap items-center justify-between gap-2 px-6 py-3">
              <p className="text-xs font-bold text-[#0F766E]">
                {lang === 'ar'
                  ? '١. هوية المريض ورقم الزيارة وتوقيع الطبيب'
                  : '1. Patient Identity, Encounter ID & Clinician Signature'}
              </p>
              <span
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 text-[11px] font-bold ${
                  isSignedFinal
                    ? 'border-[#059669]/25 bg-[#ECFDF5] text-[#059669]'
                    : 'border-[#F59E0B]/30 bg-[#FFFBEB] text-[#B45309]'
                }`}
              >
                {isSignedFinal ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5" />
                )}
                <span>
                  {isSignedFinal
                    ? lang === 'ar'
                      ? 'معتمد وموقع'
                      : 'Verified & Signed'
                    : lang === 'ar'
                      ? 'مسودة غير موقعة'
                      : 'Draft Preview'}
                </span>
              </span>
            </div>

            <div className="flex flex-col gap-6 p-6 md:flex-row md:items-center md:justify-between">
              <div className="space-y-2 text-xs">
                <p
                  className={`text-sm font-bold ${
                    isSignedFinal ? 'text-[#059669]' : 'text-[#B45309]'
                  }`}
                >
                  {isSignedFinal
                    ? lang === 'ar'
                      ? 'مستند تعليمات مريض معتمد وموقع'
                      : 'SIGNED & VERIFIED PATIENT INSTRUCTION PACK'
                    : lang === 'ar'
                      ? 'مسودة معاينة غير موقعة — للاستعراض السريري فقط'
                      : 'UNVERIFIED DRAFT PREVIEW — NOT FOR PATIENT DISTRIBUTION'}
                </p>

                <p className="text-base font-bold text-[#0F2744]" dir="auto">
                  {intake.patientName || '—'} ·{' '}
                  <span className="font-mono tabular-nums" dir="ltr">
                    {intake.patientId || '—'}
                  </span>
                  {intake.patientEmail && (
                    <>
                      {' · '}
                      <span className="font-mono text-xs font-medium text-[#0F766E]" dir="ltr">
                        {intake.patientEmail}
                      </span>
                    </>
                  )}
                </p>

                {signature?.signed ? (
                  <div
                    className="space-y-0.5 font-mono tabular-nums text-[11px] text-[#475569]"
                    dir="ltr"
                  >
                    <p>
                      Encounter: {signature.encounterId} · Version: v{signature.documentVersion} ·
                      Specialty:{' '}
                      {structured.specialty.clinicianOverrideSpecialty ||
                        structured.specialty.primarySpecialtyEn}{' '}
                      · Audit: {signature.auditSummaryStatus}
                    </p>
                    <p>
                      Signed By: {signature.clinicianName} ({signature.clinicianRole}) ·{' '}
                      {new Date(signature.timestamp).toLocaleString()}
                    </p>
                    <p>Integrity Hash: {signature.integrityHash}</p>
                  </div>
                ) : (
                  <p className="font-medium text-[#B45309]">
                    {lang === 'ar'
                      ? 'بانتظار التوقيع النهائي من الطبيب المعالج'
                      : 'Awaiting Attending Clinician signature'}
                  </p>
                )}

                <p className="text-[11px] text-[#64748B]">{patientPack.provenanceGuardNote}</p>
              </div>

              {/* QR Code Verification */}
              <div className="flex items-center gap-4 rounded-xl border border-[#0F2744]/12 bg-[#F8FAFC] p-3.5 shrink-0">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt={t.qrVerificationTitle}
                    className="h-24 w-24 rounded-md bg-white p-1 object-contain ring-1 ring-[#0F2744]/10"
                  />
                ) : (
                  <div className="flex h-24 w-24 items-center justify-center rounded-md bg-white ring-1 ring-[#0F2744]/10">
                    <QrCode className="h-9 w-9 text-[#0D9488]" />
                  </div>
                )}
                <div className="max-w-[140px] text-[11px] text-[#475569]">
                  <p className="font-bold text-[#0F2744]">{t.qrVerificationTitle}</p>
                  <p className="mt-1">
                    {isSignedFinal
                      ? lang === 'ar'
                        ? 'يمسح للتحقق من رقم الزيارة والنسخة والتوقيع.'
                        : 'Scan to verify encounter ID, version, and hash.'
                      : lang === 'ar'
                        ? 'رمز معاينة غير معتمد حتى التوقيع.'
                        : 'Draft QR only until signed.'}
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Sections 2–5: Bilingual Columns Matching Google Form Template */}
          <section className="grid gap-5 lg:grid-cols-2">
            <InstructionColumn
              title={
                (patientPack.arabicDialect || arabicDialect) === 'egyptian_colloquial'
                  ? 'تعليمات المريض بالعامية المصرية'
                  : 'تعليمات المريض باللغة العربية الفصحى'
              }
              dir="rtl"
              section={patientPack.arabic}
              diagnoses={diagnosisItems}
              signedTimestamp={signature?.signed ? signature.timestamp : undefined}
              headerAction={
                groqConfigured ||
                geminiTtsConfigured ||
                (typeof window !== 'undefined' && 'speechSynthesis' in window) ? (
                  <button
                    type="button"
                    disabled={ttsLoading}
                    onClick={() => void handlePlayArabicPackTts()}
                    className="no-print inline-flex items-center gap-1.5 rounded-lg border border-[#0D9488]/30 bg-white px-3 py-1.5 text-xs font-semibold text-[#0F766E] transition-colors hover:bg-[#0D9488] hover:text-white disabled:opacity-55 cursor-pointer"
                  >
                    {ttsLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : ttsPlaying ? (
                      <VolumeX className="h-3.5 w-3.5" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {ttsLoading
                        ? lang === 'ar'
                          ? 'جاري التحضير...'
                          : 'Preparing audio...'
                        : ttsPlaying
                          ? lang === 'ar'
                            ? 'إيقاف الصوت'
                            : 'Stop Audio'
                          : lang === 'ar'
                            ? 'استمع بالمصري'
                            : 'Listen (EGY AR)'}
                    </span>
                  </button>
                ) : null
              }
              labels={{
                section2Title: '٢. ملخص الحالة والتشخيصات',
                condition: 'ملخص الحالة الطبية',
                diagnosesLabel: 'التشخيصات الترميزية (ICD-10-CM)',
                section3Title: '٣. تعليمات الأدوية والعلاج',
                medications: 'تعليمات الأدوية والاحتياطات',
                treatment: 'تعليمات الخطة العلاجية',
                section4Title: '٤. علامات الخطر والطوارئ ونمط الحياة',
                warnings: 'علامات الخطر والتحذير',
                emergency: 'متى تطلب الرعاية الطارئة فوراً:',
                lifestyle: 'تعديلات نمط الحياة',
                diet: 'التوصيات الغذائية',
                section5Title: '٥. المتابعة والتواصل وتوقيت التوقيع',
                followUp: 'جدول المتابعة',
                contact: 'التواصل والإحالة',
                timestampLabel: 'توقيت التوقيع المعتمد',
              }}
            />

            {ttsError && (
              <div className="lg:col-span-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs font-medium text-[#DC2626]">
                {ttsError}
              </div>
            )}

            <InstructionColumn
              title="Patient Instructions (English)"
              dir="ltr"
              section={patientPack.english}
              diagnoses={diagnosisItems}
              signedTimestamp={signature?.signed ? signature.timestamp : undefined}
              labels={{
                section2Title: '2. Condition Explanation & ICD-10 Diagnoses',
                condition: 'Condition Explanation',
                diagnosesLabel: 'ICD-10-CM Diagnoses',
                section3Title: '3. Medications & Treatment Instructions',
                medications: 'Medication Instructions & Precautions',
                treatment: 'Treatment Instructions',
                section4Title: '4. Warning Signs, Emergency Care, Lifestyle & Diet',
                warnings: 'Warning Signs',
                emergency: 'When to Seek Immediate Emergency Care:',
                lifestyle: 'Lifestyle Modifications',
                diet: 'Dietary Recommendations',
                section5Title: '5. Follow-Up Schedule, Contact & Signed Timestamp',
                followUp: 'Follow-Up Schedule',
                contact: 'Contact & Referral Instructions',
                timestampLabel: 'Signed Verification Timestamp',
              }}
            />
          </section>
        </div>
      )}
    </div>
  );
}
