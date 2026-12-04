import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Eraser,
  FileText,
  FlaskConical,
  Loader2,
  Mail,
  Paperclip,
  Sparkles,
  Stethoscope,
  Trash2,
} from 'lucide-react';
import { useState, type ChangeEvent } from 'react';
import { getUiCopy } from '../i18n/translations.ts';
import { isValidEmailAddress } from '../utils/googleFormExport.ts';
import { EgyptianDialectAssistant } from './EgyptianDialectAssistant.tsx';
import { MedicalScribeBar } from './MedicalScribeBar.tsx';
import type {
  AiProviderPreference,
  AttachmentSummary,
  ClinicalIntakeData,
  ClinicianRole,
  EncounterState,
  ProvenanceStatus,
  ScribeMetadata,
  UiLanguage,
} from '../types/clinical.ts';

interface Tab1IntakeProps {
  lang: UiLanguage;
  role: ClinicianRole;
  preferredProvider: AiProviderPreference;
  encounter: EncounterState;
  analyzing: boolean;
  transcribingScribe: boolean;
  structuringScribe: boolean;
  transcribeConfigured: boolean;
  scribeError: string;
  generatingDemo: boolean;
  autoExtract: boolean;
  onToggleAutoExtract: (enabled: boolean) => void;
  errorMessage: string;
  onUpdateIntake: (patch: Partial<ClinicalIntakeData>) => void;
  onApplyEgyptianPatch: (patch: Partial<ClinicalIntakeData>, appendRawNote?: string) => void;
  onUpdateScribe: (patch: Partial<ScribeMetadata>) => void;
  onTranscribeAndStructure: (audioBlob: Blob, filename: string) => void;
  onRestructureTranscript: () => void;
  onAnalyze: () => void;
  onGenerateSyntheticDemo: () => void;
  onResetBlank: () => void;
  onOverrideSpecialty: (specialtyName: string) => void;
  onUpdateSoapField: (field: 'subjective' | 'objective' | 'assessment' | 'plan', val: string) => void;
  onGoToAudit: () => void;
}

const PROVENANCE_STYLES: Record<ProvenanceStatus, string> = {
  documented: 'text-[#059669]',
  inferred: 'text-[#0D9488]',
  missing: 'text-[#DC2626]',
  needs_verification: 'text-[#B45309]',
};

export function Tab1Intake({
  lang,
  role,
  preferredProvider,
  encounter,
  analyzing,
  transcribingScribe,
  structuringScribe,
  transcribeConfigured,
  scribeError,
  generatingDemo,
  autoExtract,
  onToggleAutoExtract,
  errorMessage,
  onUpdateIntake,
  onApplyEgyptianPatch,
  onUpdateScribe,
  onTranscribeAndStructure,
  onRestructureTranscript,
  onAnalyze,
  onGenerateSyntheticDemo,
  onResetBlank,
  onOverrideSpecialty,
  onUpdateSoapField,
  onGoToAudit,
}: Tab1IntakeProps) {
  const t = getUiCopy(lang);
  const { intake, structured } = encounter;
  const [comparisonView, setComparisonView] = useState<'split' | 'raw' | 'structured'>('split');

  const soapInput = intake.soapInput || {
    subjective: '',
    objective: '',
    assessment: '',
    plan: '',
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const newAttachments: AttachmentSummary[] = [];
    for (const file of Array.from(files).slice(0, 4)) {
      if (file.size > 512 * 1024) continue;
      const text = await file.text().catch(() => '');
      newAttachments.push({
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: file.name,
        mimeType: file.type || 'text/plain',
        sizeBytes: file.size,
        extractedText: text.slice(0, 4000),
      });
    }

    onUpdateIntake({
      attachments: [...intake.attachments, ...newAttachments],
    });
    e.target.value = '';
  };

  const removeAttachment = (id: string) => {
    onUpdateIntake({
      attachments: intake.attachments.filter((a) => a.id !== id),
    });
  };

  return (
    <div className="space-y-5">
      {/* Synthetic Demo Banner (only shown if user explicitly generated a synthetic case) */}
      {encounter.isSyntheticDemo && (
        <div className="flex items-center justify-between gap-4 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-2.5 text-xs font-medium text-[#92400E]">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-[#B45309]" />
            <span>{t.syntheticBanner}</span>
          </div>
          <button
            type="button"
            onClick={onResetBlank}
            className="text-xs font-semibold text-[#0F766E] hover:underline cursor-pointer"
          >
            {t.clearIntakeBtn}
          </button>
        </div>
      )}

      {/* Compact Workspace Action Header */}
      <section className="clinical-surface rounded-2xl px-6 py-4.5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl">
            <h1 className="text-xl font-bold tracking-tight text-[#0F2744] text-balance">
              {t.intakeTitle}
            </h1>
            <p className="mt-1 text-xs leading-relaxed text-[#52657D]">
              {t.intakeSubtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onGenerateSyntheticDemo}
              disabled={generatingDemo || analyzing || transcribingScribe || structuringScribe}
              className="inline-flex items-center gap-2 rounded-lg border border-[#0F2744]/15 bg-white px-3.5 py-2 text-xs font-semibold text-[#0F2744] transition-all duration-150 hover:border-[#0D9488]/45 hover:bg-[#F8FAFC] active:scale-[0.99] disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              {generatingDemo ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0D9488]" />
              ) : (
                <FlaskConical className="h-3.5 w-3.5 text-[#0D9488]" />
              )}
              <span>{generatingDemo ? t.generatingSynthetic : t.generateSyntheticBtn}</span>
            </button>

            <button
              type="button"
              onClick={onResetBlank}
              disabled={analyzing || generatingDemo || transcribingScribe || structuringScribe}
              className="inline-flex items-center gap-2 rounded-lg border border-[#0F2744]/12 bg-[#F8FAFC] px-3.5 py-2 text-xs font-medium text-[#475569] transition-all duration-150 hover:bg-[#F1F5F9] hover:text-[#0F2744] active:scale-[0.99] whitespace-nowrap cursor-pointer"
            >
              <Eraser className="h-3.5 w-3.5" />
              <span>{t.clearIntakeBtn}</span>
            </button>

            <button
              type="button"
              onClick={onAnalyze}
              disabled={analyzing || generatingDemo || transcribingScribe || structuringScribe}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0D9488] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-all duration-150 hover:bg-[#0F766E] active:scale-[0.99] disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              {analyzing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>{analyzing ? t.analyzingBtn : t.analyzeBtn}</span>
            </button>
          </div>
        </div>

        {errorMessage && (
          <div className="mt-3.5 flex items-center gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs font-medium text-[#DC2626]">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}
      </section>

      {/* Interactive Egyptian Arabic Voice & Text Clinical Copilot */}
      <EgyptianDialectAssistant
        lang={lang}
        role={role}
        encounter={encounter}
        preferredProvider={preferredProvider}
        onApplyIntakePatch={onApplyEgyptianPatch}
      />

      {/* Structured Intake Form + Unstructured Consultation Notes */}
      <section className="grid gap-5 lg:grid-cols-12 items-stretch">
        {/* Left / Start column: Patient Identification & Structured Inputs */}
        <div className="clinical-surface overflow-hidden rounded-2xl lg:col-span-6 flex flex-col">
          <div className="clinical-card-header px-5 py-3.5">
            <h2 className="text-sm font-bold tracking-tight text-[#0F2744]">
              {t.patientIdentitySection}
            </h2>
          </div>

          <div className="flex-1 p-5 space-y-4">
            <div className="grid gap-3.5 sm:grid-cols-2">
              <label className="block text-xs">
                <span className="mb-1.5 block font-semibold text-[#334155]">{t.patientName}</span>
                <input
                  type="text"
                  dir="auto"
                  value={intake.patientName}
                  onChange={(e) => onUpdateIntake({ patientName: e.target.value })}
                  className="clinical-input w-full rounded-lg px-3 py-2 text-[13px]"
                />
              </label>

              <label className="block text-xs">
                <span className="mb-1.5 block font-semibold text-[#334155]">{t.patientId}</span>
                <input
                  type="text"
                  dir="ltr"
                  value={intake.patientId}
                  onChange={(e) => onUpdateIntake({ patientId: e.target.value })}
                  className="clinical-input w-full rounded-lg px-3 py-2 font-mono tabular-nums text-[13px]"
                />
              </label>

              <label className="block text-xs">
                <span className="mb-1.5 block font-semibold text-[#334155]">{t.ageOrDob}</span>
                <input
                  type="text"
                  dir="auto"
                  value={intake.ageOrDob}
                  onChange={(e) => onUpdateIntake({ ageOrDob: e.target.value })}
                  className="clinical-input w-full rounded-lg px-3 py-2 text-[13px]"
                />
              </label>

              <label className="block text-xs">
                <span className="mb-1.5 block font-semibold text-[#334155]">{t.sex}</span>
                <select
                  value={intake.sex}
                  onChange={(e) => onUpdateIntake({ sex: e.target.value })}
                  className="clinical-input w-full rounded-lg px-3 py-2 text-[13px] cursor-pointer"
                >
                  <option value="">{t.sexOptions.unspecified}</option>
                  <option value="Female">{t.sexOptions.female}</option>
                  <option value="Male">{t.sexOptions.male}</option>
                </select>
              </label>

              <label className="block text-xs">
                <span className="mb-1.5 block font-semibold text-[#334155]">{t.encounterDate}</span>
                <input
                  type="date"
                  dir="ltr"
                  value={intake.encounterDate}
                  onChange={(e) => onUpdateIntake({ encounterDate: e.target.value })}
                  className="clinical-input w-full rounded-lg px-3 py-2 font-mono tabular-nums text-[13px]"
                />
              </label>

              <label className="block text-xs">
                <span className="mb-1.5 block font-semibold text-[#334155]">{t.clinicianName}</span>
                <input
                  type="text"
                  dir="auto"
                  value={intake.clinicianName}
                  onChange={(e) => onUpdateIntake({ clinicianName: e.target.value })}
                  className="clinical-input w-full rounded-lg px-3 py-2 text-[13px]"
                />
              </label>

              <label className="block text-xs sm:col-span-2">
                <span className="mb-1.5 flex items-center gap-1.5 font-semibold text-[#334155]">
                  <Mail className="h-3.5 w-3.5 text-[#0D9488]" />
                  <span>{t.patientEmail}</span>
                  <span className="text-[11px] font-normal text-[#64748B]">
                    {lang === 'ar' ? '(بريد إلكتروني فقط)' : '(Email only)'}
                  </span>
                </span>
                <input
                  type="email"
                  dir="ltr"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="patient@example.com"
                  value={intake.patientEmail || ''}
                  onChange={(e) => onUpdateIntake({ patientEmail: e.target.value })}
                  className={`clinical-input w-full rounded-lg px-3 py-2 font-mono text-[13px] placeholder:text-[#94A3B8] ${
                    (intake.patientEmail || '').trim() &&
                    !isValidEmailAddress(intake.patientEmail || '')
                      ? '!border-[#DC2626] focus:!shadow-[0_0_0_3px_rgba(220,38,38,0.12)]'
                      : ''
                  }`}
                />
                {(intake.patientEmail || '').trim() &&
                  !isValidEmailAddress(intake.patientEmail || '') && (
                    <p className="mt-1 text-[11px] font-medium text-[#DC2626]">
                      {lang === 'ar'
                        ? 'يرجى إدخال عنوان بريد إلكتروني صالح فقط (مثال: name@domain.com).'
                        : 'Please enter a valid email address only (e.g., name@domain.com).'}
                    </p>
                  )}
              </label>
            </div>

            <div className="border-t border-[#0F2744]/8 pt-4 space-y-3.5">
              <label className="block text-xs">
                <span className="mb-1.5 block font-semibold text-[#334155]">{t.chiefComplaint}</span>
                <input
                  type="text"
                  dir="auto"
                  value={intake.chiefComplaint}
                  onChange={(e) => onUpdateIntake({ chiefComplaint: e.target.value })}
                  className="clinical-input w-full rounded-lg px-3 py-2 text-[13px]"
                />
              </label>

              <div className="grid gap-3.5 sm:grid-cols-2">
                <label className="block text-xs">
                  <span className="mb-1.5 block font-semibold text-[#334155]">{t.vitalsText}</span>
                  <textarea
                    rows={2}
                    dir="auto"
                    value={intake.vitalsText}
                    onChange={(e) => onUpdateIntake({ vitalsText: e.target.value })}
                    className="clinical-input w-full rounded-lg px-3 py-2 text-[13px]"
                  />
                </label>

                <label className="block text-xs">
                  <span className="mb-1.5 block font-semibold text-[#334155]">{t.allergiesText}</span>
                  <textarea
                    rows={2}
                    dir="auto"
                    value={intake.allergiesText}
                    onChange={(e) => onUpdateIntake({ allergiesText: e.target.value })}
                    className="clinical-input w-full rounded-lg px-3 py-2 text-[13px]"
                  />
                </label>
              </div>

              <label className="block text-xs">
                <span className="mb-1.5 block font-semibold text-[#334155]">
                  {t.medicationHistoryText}
                </span>
                <textarea
                  rows={2}
                  dir="auto"
                  value={intake.medicationHistoryText}
                  onChange={(e) => onUpdateIntake({ medicationHistoryText: e.target.value })}
                  className="clinical-input w-full rounded-lg px-3 py-2 text-[13px]"
                />
              </label>

              <label className="block text-xs">
                <span className="mb-1.5 block font-semibold text-[#334155]">{t.labResultsText}</span>
                <textarea
                  rows={2}
                  dir="auto"
                  value={intake.labResultsText}
                  onChange={(e) => onUpdateIntake({ labResultsText: e.target.value })}
                  className="clinical-input w-full rounded-lg px-3 py-2 text-[13px]"
                />
              </label>
            </div>
          </div>
        </div>

        {/* Right / End column: Single-Area SOAP Note Input + Auto-Extract + Observations + Attachments */}
        <div className="clinical-surface overflow-hidden rounded-2xl lg:col-span-6 flex flex-col">
          <div className="clinical-card-header flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
            <span className="text-sm font-bold tracking-tight text-[#0F2744]">{t.rawNotes}</span>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#334155] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoExtract}
                onChange={(e) => onToggleAutoExtract(e.target.checked)}
                className="h-4 w-4 rounded accent-[#0D9488]"
              />
              <span>{t.autoExtractLabel}</span>
            </label>
          </div>

          <div className="flex-1 p-5 space-y-4">
            {analyzing && autoExtract && !transcribingScribe && !structuringScribe && (
              <div className="flex items-center gap-2 rounded-lg border border-[#0D9488]/20 bg-[#F0FDFA] px-3 py-2 text-xs font-medium text-[#0F766E]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>{t.autoExtractingBadge}</span>
              </div>
            )}

            <MedicalScribeBar
              lang={lang}
              scribe={
                intake.scribe || {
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
                }
              }
              transcribeConfigured={transcribeConfigured}
              transcribing={transcribingScribe}
              structuring={structuringScribe}
              scribeError={scribeError}
              onUpdateScribe={onUpdateScribe}
              onTranscribeAndStructure={onTranscribeAndStructure}
              onRestructureTranscript={onRestructureTranscript}
            />

            <label className="block text-xs">
              <textarea
                rows={9}
                dir="auto"
                placeholder={t.rawNotesPlaceholder}
                value={intake.rawNotes}
                onChange={(e) => onUpdateIntake({ rawNotes: e.target.value })}
                className="clinical-input w-full rounded-xl p-3.5 text-[13px] leading-relaxed placeholder:text-[#94A3B8]"
              />
            </label>

            <label className="block text-xs">
              <span className="mb-1.5 block font-semibold text-[#334155]">
                {t.clinicalObservations}
              </span>
              <textarea
                rows={2}
                dir="auto"
                value={intake.clinicalObservations}
                onChange={(e) => onUpdateIntake({ clinicalObservations: e.target.value })}
                className="clinical-input w-full rounded-lg px-3 py-2 text-[13px]"
              />
            </label>

            <label className="flex items-center gap-2.5 rounded-xl border border-[#0F2744]/10 bg-[#F8FAFC] px-3.5 py-2 text-xs font-medium text-[#0F2744] transition-colors hover:border-[#0D9488]/35 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={Boolean(intake.encounterWithoutExam)}
                onChange={(e) => onUpdateIntake({ encounterWithoutExam: e.target.checked })}
                className="h-4 w-4 rounded accent-[#0D9488]"
              />
              <span>{t.encounterWithoutExamLabel}</span>
            </label>

            {/* Optional Attachments */}
            <div className="rounded-xl border border-dashed border-[#0F2744]/18 bg-[#F8FAFC] px-4 py-3 transition-colors hover:border-[#0D9488]/40">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-[#0F2744]">{t.attachmentsLabel}</p>
                  <p className="mt-0.5 text-[11px] text-[#52657D]">{t.attachmentsHint}</p>
                </div>
                <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#0F2744]/15 bg-white px-3 py-1.5 text-xs font-semibold text-[#0F2744] transition-colors hover:border-[#0D9488]/45 hover:text-[#0F766E] cursor-pointer">
                  <Paperclip className="h-3.5 w-3.5 text-[#0D9488]" />
                  <span>{lang === 'ar' ? 'إرفاق ملف' : 'Attach File'}</span>
                  <input
                    type="file"
                    multiple
                    accept=".txt,.csv,.json,.md,text/plain"
                    onChange={(e) => void handleFileUpload(e)}
                    className="hidden"
                  />
                </label>
              </div>

              {intake.attachments.length > 0 && (
                <ul className="mt-2.5 divide-y divide-[#0F2744]/8 border-t border-[#0F2744]/10 pt-2">
                  {intake.attachments.map((att) => (
                    <li key={att.id} className="flex items-center justify-between py-1.5 text-xs">
                      <span className="flex items-center gap-2 text-[#0F2744]" dir="ltr">
                        <FileText className="h-3.5 w-3.5 text-[#0D9488]" />
                        <span>{att.name}</span>
                        <span className="font-mono tabular-nums text-[11px] text-[#64748B]">
                          ({Math.ceil(att.sizeBytes / 1024)} KB)
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => removeAttachment(att.id)}
                        className="text-[#DC2626] transition-opacity hover:opacity-75 cursor-pointer"
                        aria-label="Remove attachment"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Post-Analysis Structured Output & Raw Source Comparison */}
      {(analyzing || structuringScribe) && (
        <section className="clinical-surface rounded-2xl p-5 space-y-4">
          <div className="flex items-center gap-3 text-sm font-semibold text-[#0F766E]">
            <Loader2 className="h-5 w-5 animate-spin text-[#0D9488]" />
            <span>{t.analyzingBtn}</span>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="h-20 animate-pulse rounded-xl bg-[#0F2744]/5" />
            <div className="h-20 animate-pulse rounded-xl bg-[#0F2744]/5" />
            <div className="h-20 animate-pulse rounded-xl bg-[#0F2744]/5" />
          </div>
        </section>
      )}

      {!analyzing && structured && (
        <section className="clinical-surface overflow-hidden rounded-2xl">
          {/* Dynamic Specialty Detection Header */}
          <div className="clinical-card-header flex flex-col gap-4 px-6 py-4.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#0F766E]">
                <Stethoscope className="h-4 w-4 text-[#0D9488]" />
                <span>{t.detectedSpecialtyLabel}</span>
                <span aria-hidden="true" className="h-3 w-px bg-[#CBD5E1]" />
                <span className="font-mono tabular-nums text-[#0F2744]">
                  {Math.round(structured.specialty.confidenceScore * 100)}%
                </span>
                <span aria-hidden="true" className="h-3 w-px bg-[#CBD5E1]" />
                <span className="text-[#52657D] font-medium">{structured.aiProviderUsed}</span>
              </div>

              <h2 className="text-lg font-bold tracking-tight text-[#0F2744]" dir="auto">
                {structured.specialty.clinicianOverrideSpecialty
                  ? `${structured.specialty.clinicianOverrideSpecialty} (${lang === 'ar' ? 'تحديد يدوي' : 'Clinician Override'})`
                  : lang === 'ar'
                    ? `${structured.specialty.primarySpecialtyAr} — ${structured.specialty.primarySpecialtyEn}`
                    : `${structured.specialty.primarySpecialtyEn} — ${structured.specialty.primarySpecialtyAr}`}
              </h2>

              {structured.specialty.secondarySpecialties.length > 0 && (
                <p className="text-xs text-[#52657D]" dir="auto">
                  {t.secondarySpecialtiesLabel}:{' '}
                  {structured.specialty.secondarySpecialties
                    .map((s) => (lang === 'ar' ? s.nameAr : s.nameEn))
                    .join(' · ')}
                </p>
              )}

              <p className="text-xs leading-relaxed text-[#475569]" dir="auto">
                {lang === 'ar'
                  ? structured.specialty.rationaleAr
                  : structured.specialty.rationaleEn}
              </p>
            </div>

            <div className="flex flex-wrap items-end gap-2.5 shrink-0">
              <label className="text-xs">
                <span className="mb-1 block font-semibold text-[#334155]">
                  {t.specialtyOverrideLabel}
                </span>
                <input
                  type="text"
                  dir="auto"
                  placeholder={lang === 'ar' ? 'أدخل تخصصاً بديلاً...' : 'Override specialty...'}
                  value={structured.specialty.clinicianOverrideSpecialty}
                  onChange={(e) => onOverrideSpecialty(e.target.value)}
                  className="clinical-input rounded-lg px-3 py-1.5 text-xs placeholder:text-[#94A3B8]"
                />
              </label>

              <button
                type="button"
                onClick={onGoToAudit}
                className="inline-flex items-center gap-2 rounded-lg bg-[#059669] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-all duration-150 hover:bg-[#047857] active:scale-[0.99] whitespace-nowrap cursor-pointer"
              >
                <span>{t.proceedToAuditBtn}</span>
                {lang === 'ar' ? (
                  <ArrowLeft className="h-4 w-4" />
                ) : (
                  <ArrowRight className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <div className="p-6 space-y-5">
            {structured.specialty.isAmbiguous && (
              <div className="flex items-start gap-2.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3.5 text-xs text-[#78350F]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
                <div>
                  <p className="font-semibold">{t.uncertaintyWarningTitle}</p>
                  <p className="mt-0.5 text-[#92400E]" dir="auto">
                    {lang === 'ar'
                      ? structured.specialty.uncertaintyNoteAr
                      : structured.specialty.uncertaintyNoteEn}
                  </p>
                </div>
              </div>
            )}

            {/* Comparison Switcher: Raw Input vs Structured Output */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <h3 className="text-sm font-bold tracking-tight text-[#0F2744]">{t.rawVsStructuredTitle}</h3>
              <div className="flex items-center gap-0.5 rounded-lg border border-[#0F2744]/10 bg-[#F1F5F9] p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setComparisonView('split')}
                  className={`rounded-md px-3 py-1 font-semibold transition-all duration-150 cursor-pointer ${
                    comparisonView === 'split'
                      ? 'bg-white text-[#0F2744] shadow-2xs'
                      : 'text-[#52657D] hover:text-[#0F2744]'
                  }`}
                >
                  {lang === 'ar' ? 'عرض مقارن' : 'Side-by-Side'}
                </button>
                <button
                  type="button"
                  onClick={() => setComparisonView('raw')}
                  className={`rounded-md px-3 py-1 font-semibold transition-all duration-150 cursor-pointer ${
                    comparisonView === 'raw'
                      ? 'bg-white text-[#0F2744] shadow-2xs'
                      : 'text-[#52657D] hover:text-[#0F2744]'
                  }`}
                >
                  {t.rawOriginalTab}
                </button>
                <button
                  type="button"
                  onClick={() => setComparisonView('structured')}
                  className={`rounded-md px-3 py-1 font-semibold transition-all duration-150 cursor-pointer ${
                    comparisonView === 'structured'
                      ? 'bg-white text-[#0F2744] shadow-2xs'
                      : 'text-[#52657D] hover:text-[#0F2744]'
                  }`}
                >
                  {t.structuredOutputTab}
                </button>
              </div>
            </div>

            <div
              className={`grid gap-5 ${
                comparisonView === 'split' ? 'lg:grid-cols-12' : 'grid-cols-1'
              }`}
            >
              {/* Preserved Raw Source */}
              {comparisonView !== 'structured' && (
                <div
                  className={`rounded-xl border border-[#0F2744]/10 bg-[#F8FAFC] p-4 ${
                    comparisonView === 'split' ? 'lg:col-span-4' : ''
                  }`}
                >
                  <h4 className="border-b border-[#0F2744]/8 pb-2 text-xs font-bold text-[#0F2744]">
                    {t.rawOriginalTab}
                  </h4>
                  <div className="mt-3 space-y-2.5 text-xs leading-relaxed text-[#334155]" dir="auto">
                    <div>
                      <span className="font-semibold text-[#0F2744]">{t.chiefComplaint}: </span>
                      <span>{intake.chiefComplaint || '—'}</span>
                    </div>
                    <div>
                      <span className="font-semibold text-[#0F2744]">{t.vitalsText}: </span>
                      <span>{intake.vitalsText || '—'}</span>
                    </div>
                    <div>
                      <span className="font-semibold text-[#0F2744]">{t.allergiesText}: </span>
                      <span>{intake.allergiesText || '—'}</span>
                    </div>
                    <div>
                      <span className="font-semibold text-[#0F2744]">{t.medicationHistoryText}: </span>
                      <span>{intake.medicationHistoryText || '—'}</span>
                    </div>
                    {(soapInput.subjective ||
                      soapInput.objective ||
                      soapInput.assessment ||
                      soapInput.plan) && (
                      <div className="space-y-1.5 border-t border-[#0F2744]/10 pt-2">
                        {soapInput.subjective && (
                          <p>
                            <strong>S:</strong> {soapInput.subjective}
                          </p>
                        )}
                        {soapInput.objective && (
                          <p>
                            <strong>O:</strong> {soapInput.objective}
                          </p>
                        )}
                        {soapInput.assessment && (
                          <p>
                            <strong>A:</strong> {soapInput.assessment}
                          </p>
                        )}
                        {soapInput.plan && (
                          <p>
                            <strong>P:</strong> {soapInput.plan}
                          </p>
                        )}
                      </div>
                    )}
                    {intake.rawNotes && (
                      <div className="border-t border-[#0F2744]/10 pt-2 whitespace-pre-wrap">
                        {intake.rawNotes}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Structured SOAP + Core + Specialty Fields */}
              {comparisonView !== 'raw' && (
                <div
                  className={`space-y-5 ${comparisonView === 'split' ? 'lg:col-span-8' : ''}`}
                >
                  {/* Editable SOAP Summary */}
                  <div>
                    <h4 className="mb-2.5 text-xs font-bold text-[#0F2744]">{t.soapSummaryTitle}</h4>
                    <div className="grid gap-3 md:grid-cols-2">
                      {(['subjective', 'objective', 'assessment', 'plan'] as const).map((key) => (
                        <label
                          key={key}
                          className="block overflow-hidden rounded-xl border border-[#0F2744]/12 bg-white transition-colors focus-within:border-[#0D9488] focus-within:ring-3 focus-within:ring-[#0D9488]/10"
                        >
                          <span className="block border-b border-[#0F2744]/8 bg-[#F8FAFC] px-3 py-1.5 text-[11px] font-bold capitalize tracking-wide text-[#0F766E]">
                            {key}
                          </span>
                          <textarea
                            rows={3}
                            dir="auto"
                            value={structured.soapSummary[key]}
                            onChange={(e) => onUpdateSoapField(key, e.target.value)}
                            className="w-full resize-y bg-white p-3 text-xs leading-relaxed text-[#0F2744] focus:outline-none"
                          />
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Core Domains Table */}
                  <div>
                    <h4 className="mb-2.5 text-xs font-bold text-[#0F2744]">{t.coreFieldsTitle}</h4>
                    <div className="overflow-hidden rounded-xl border border-[#0F2744]/10 bg-white">
                      <table className="w-full text-start text-xs">
                        <thead className="border-b border-[#0F2744]/10 bg-[#F8FAFC] text-[#52657D]">
                          <tr>
                            <th className="px-3.5 py-2 font-semibold">
                              {lang === 'ar' ? 'العنصر السريري' : 'Clinical Domain'}
                            </th>
                            <th className="px-3.5 py-2 font-semibold">
                              {lang === 'ar' ? 'المحتوى الموثق' : 'Documented Content'}
                            </th>
                            <th className="px-3.5 py-2 font-semibold">
                              {lang === 'ar' ? 'مصدر المعلومة' : 'Provenance'}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#0F2744]/8">
                          {structured.coreFields.map((field) => (
                            <tr key={field.id} className="transition-colors hover:bg-[#F8FAFC]">
                              <td className="px-3.5 py-2.5 font-semibold text-[#0F2744] align-top">
                                {lang === 'ar' ? field.labelAr : field.labelEn}
                              </td>
                              <td className="px-3.5 py-2.5 text-[#334155] align-top" dir="auto">
                                {field.value}
                              </td>
                              <td className="px-3.5 py-2.5 align-top whitespace-nowrap">
                                <span className={`font-semibold ${PROVENANCE_STYLES[field.provenance]}`}>
                                  {t.provenance[field.provenance]}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Adapted Specialty Fields */}
                  {structured.specialtyFields.length > 0 && (
                    <div>
                      <h4 className="mb-2.5 text-xs font-bold text-[#0F2744]">
                        {t.specialtyFieldsTitle}
                      </h4>
                      <div className="grid gap-3 md:grid-cols-2">
                        {structured.specialtyFields.map((sf) => (
                          <div
                            key={sf.id}
                            className="rounded-xl border border-[#0F2744]/10 bg-[#F8FAFC]/70 p-3.5 text-xs transition-colors hover:border-[#0D9488]/25"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[#0F2744]">
                                {lang === 'ar' ? sf.labelAr : sf.labelEn}
                              </span>
                              <span className={`font-semibold ${PROVENANCE_STYLES[sf.provenance]}`}>
                                {t.provenance[sf.provenance]}
                              </span>
                            </div>
                            <p className="mt-1.5 leading-relaxed text-[#334155]" dir="auto">
                              {sf.value}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Ambiguous & Missing Callouts */}
                  {(structured.ambiguousStatements.length > 0 ||
                    structured.missingCriticalFields.length > 0) && (
                    <div className="grid gap-4 md:grid-cols-2">
                      {structured.ambiguousStatements.length > 0 && (
                        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 text-xs">
                          <h5 className="font-bold text-[#92400E]">{t.ambiguousTitle}</h5>
                          <ul className="mt-2 list-disc space-y-1 ps-4 text-[#78350F]" dir="auto">
                            {structured.ambiguousStatements.map((item, idx) => (
                              <li key={idx}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {structured.missingCriticalFields.length > 0 && (
                        <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-4 text-xs">
                          <h5 className="font-bold text-[#991B1B]">{t.missingCriticalTitle}</h5>
                          <ul className="mt-2 list-disc space-y-1 ps-4 text-[#7F1D1D]" dir="auto">
                            {structured.missingCriticalFields.map((item, idx) => (
                              <li key={idx}>{item}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
