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
import { MedicalScribeBar } from './MedicalScribeBar.tsx';
import type {
  AttachmentSummary,
  ClinicalIntakeData,
  EncounterState,
  ProvenanceStatus,
  ScribeMetadata,
  UiLanguage,
} from '../types/clinical.ts';

interface Tab1IntakeProps {
  lang: UiLanguage;
  encounter: EncounterState;
  analyzing: boolean;
  transcribingScribe: boolean;
  structuringScribe: boolean;
  groqConfigured: boolean;
  scribeError: string;
  generatingDemo: boolean;
  autoExtract: boolean;
  onToggleAutoExtract: (enabled: boolean) => void;
  errorMessage: string;
  onUpdateIntake: (patch: Partial<ClinicalIntakeData>) => void;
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
  documented: 'text-[#239B75]',
  inferred: 'text-[#1677C8]',
  missing: 'text-[#D9534F]',
  needs_verification: 'text-[#E5A23B]',
};

export function Tab1Intake({
  lang,
  encounter,
  analyzing,
  transcribingScribe,
  structuringScribe,
  groqConfigured,
  scribeError,
  generatingDemo,
  autoExtract,
  onToggleAutoExtract,
  errorMessage,
  onUpdateIntake,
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
    <div className="space-y-6">
      {/* Synthetic Demo Banner (only shown if user explicitly generated a synthetic case) */}
      {encounter.isSyntheticDemo && (
        <div className="flex items-center justify-between gap-4 rounded-xl border border-[#E5A23B]/40 bg-[#E5A23B]/10 px-4 py-2.5 text-xs font-medium text-[#183247]">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-[#E5A23B]" />
            <span>{t.syntheticBanner}</span>
          </div>
          <button
            type="button"
            onClick={onResetBlank}
            className="text-xs font-semibold text-[#1677C8] hover:underline cursor-pointer"
          >
            {t.clearIntakeBtn}
          </button>
        </div>
      )}

      {/* Hero Action Header */}
      <section className="clinical-surface rounded-2xl p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl">
            <h1 className="text-2xl font-bold tracking-tight text-[#183247] text-balance">
              {t.intakeTitle}
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-[#183247]/75">
              {t.intakeSubtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onGenerateSyntheticDemo}
              disabled={generatingDemo || analyzing || transcribingScribe || structuringScribe}
              className="inline-flex items-center gap-2 rounded-lg border border-[#1677C8]/25 bg-white px-3.5 py-2 text-xs font-semibold text-[#1677C8] transition-colors hover:bg-[#EFF7FC] disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              {generatingDemo ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FlaskConical className="h-4 w-4" />
              )}
              <span>{generatingDemo ? t.generatingSynthetic : t.generateSyntheticBtn}</span>
            </button>

            <button
              type="button"
              onClick={onResetBlank}
              disabled={analyzing || generatingDemo || transcribingScribe || structuringScribe}
              className="inline-flex items-center gap-2 rounded-lg border border-[#183247]/15 bg-white px-3.5 py-2 text-xs font-medium text-[#183247]/80 transition-colors hover:bg-[#EFF7FC] whitespace-nowrap cursor-pointer"
            >
              <Eraser className="h-4 w-4" />
              <span>{t.clearIntakeBtn}</span>
            </button>

            <button
              type="button"
              onClick={onAnalyze}
              disabled={analyzing || generatingDemo || transcribingScribe || structuringScribe}
              className="inline-flex items-center gap-2 rounded-lg bg-[#1677C8] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1262A7] disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              {analyzing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              <span>{analyzing ? t.analyzingBtn : t.analyzeBtn}</span>
            </button>
          </div>
        </div>

        {errorMessage && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-[#D9534F]/35 bg-[#D9534F]/10 px-4 py-3 text-xs font-medium text-[#D9534F]">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}
      </section>

      {/* Structured Intake Form + Unstructured Consultation Notes */}
      <section className="grid gap-6 lg:grid-cols-12 items-start">
        {/* Left / Start column: Patient Identification & Structured Inputs */}
        <div className="clinical-surface rounded-2xl p-6 lg:col-span-6 space-y-5">
          <h2 className="text-base font-bold text-[#183247]">{t.patientIdentitySection}</h2>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs">
              <span className="mb-1.5 block font-medium text-[#183247]/80">{t.patientName}</span>
              <input
                type="text"
                dir="auto"
                value={intake.patientName}
                onChange={(e) => onUpdateIntake({ patientName: e.target.value })}
                className="w-full rounded-lg border border-[#1677C8]/20 bg-white px-3 py-2 text-sm text-[#183247] focus:border-[#1677C8] focus:outline-none"
              />
            </label>

            <label className="block text-xs">
              <span className="mb-1.5 block font-medium text-[#183247]/80">{t.patientId}</span>
              <input
                type="text"
                dir="ltr"
                value={intake.patientId}
                onChange={(e) => onUpdateIntake({ patientId: e.target.value })}
                className="w-full rounded-lg border border-[#1677C8]/20 bg-white px-3 py-2 font-mono tabular-nums text-sm text-[#183247] focus:border-[#1677C8] focus:outline-none"
              />
            </label>

            <label className="block text-xs">
              <span className="mb-1.5 block font-medium text-[#183247]/80">{t.ageOrDob}</span>
              <input
                type="text"
                dir="auto"
                value={intake.ageOrDob}
                onChange={(e) => onUpdateIntake({ ageOrDob: e.target.value })}
                className="w-full rounded-lg border border-[#1677C8]/20 bg-white px-3 py-2 text-sm text-[#183247] focus:border-[#1677C8] focus:outline-none"
              />
            </label>

            <label className="block text-xs">
              <span className="mb-1.5 block font-medium text-[#183247]/80">{t.sex}</span>
              <select
                value={intake.sex}
                onChange={(e) => onUpdateIntake({ sex: e.target.value })}
                className="w-full rounded-lg border border-[#1677C8]/20 bg-white px-3 py-2 text-sm text-[#183247] focus:border-[#1677C8] focus:outline-none"
              >
                <option value="">{t.sexOptions.unspecified}</option>
                <option value="Female">{t.sexOptions.female}</option>
                <option value="Male">{t.sexOptions.male}</option>
              </select>
            </label>

            <label className="block text-xs">
              <span className="mb-1.5 block font-medium text-[#183247]/80">{t.encounterDate}</span>
              <input
                type="date"
                dir="ltr"
                value={intake.encounterDate}
                onChange={(e) => onUpdateIntake({ encounterDate: e.target.value })}
                className="w-full rounded-lg border border-[#1677C8]/20 bg-white px-3 py-2 font-mono tabular-nums text-sm text-[#183247] focus:border-[#1677C8] focus:outline-none"
              />
            </label>

            <label className="block text-xs">
              <span className="mb-1.5 block font-medium text-[#183247]/80">{t.clinicianName}</span>
              <input
                type="text"
                dir="auto"
                value={intake.clinicianName}
                onChange={(e) => onUpdateIntake({ clinicianName: e.target.value })}
                className="w-full rounded-lg border border-[#1677C8]/20 bg-white px-3 py-2 text-sm text-[#183247] focus:border-[#1677C8] focus:outline-none"
              />
            </label>

            <label className="block text-xs sm:col-span-2">
              <span className="mb-1.5 flex items-center gap-1.5 font-medium text-[#183247]/80">
                <Mail className="h-3.5 w-3.5 text-[#1677C8]" />
                <span>{t.patientEmail}</span>
                <span className="text-[11px] font-normal text-[#183247]/55">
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
                className={`w-full rounded-lg border bg-white px-3 py-2 font-mono text-sm text-[#183247] focus:outline-none ${
                  (intake.patientEmail || '').trim() &&
                  !isValidEmailAddress(intake.patientEmail || '')
                    ? 'border-[#D9534F] focus:border-[#D9534F]'
                    : 'border-[#1677C8]/20 focus:border-[#1677C8]'
                }`}
              />
              {(intake.patientEmail || '').trim() &&
                !isValidEmailAddress(intake.patientEmail || '') && (
                  <p className="mt-1 text-[11px] font-medium text-[#D9534F]">
                    {lang === 'ar'
                      ? 'يرجى إدخال عنوان بريد إلكتروني صالح فقط (مثال: name@domain.com).'
                      : 'Please enter a valid email address only (e.g., name@domain.com).'}
                  </p>
                )}
            </label>
          </div>

          <label className="block text-xs">
            <span className="mb-1.5 block font-medium text-[#183247]/80">{t.chiefComplaint}</span>
            <input
              type="text"
              dir="auto"
              value={intake.chiefComplaint}
              onChange={(e) => onUpdateIntake({ chiefComplaint: e.target.value })}
              className="w-full rounded-lg border border-[#1677C8]/20 bg-white px-3 py-2 text-sm text-[#183247] focus:border-[#1677C8] focus:outline-none"
            />
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs">
              <span className="mb-1.5 block font-medium text-[#183247]/80">{t.vitalsText}</span>
              <textarea
                rows={2}
                dir="auto"
                value={intake.vitalsText}
                onChange={(e) => onUpdateIntake({ vitalsText: e.target.value })}
                className="w-full rounded-lg border border-[#1677C8]/20 bg-white px-3 py-2 text-sm text-[#183247] focus:border-[#1677C8] focus:outline-none"
              />
            </label>

            <label className="block text-xs">
              <span className="mb-1.5 block font-medium text-[#183247]/80">{t.allergiesText}</span>
              <textarea
                rows={2}
                dir="auto"
                value={intake.allergiesText}
                onChange={(e) => onUpdateIntake({ allergiesText: e.target.value })}
                className="w-full rounded-lg border border-[#1677C8]/20 bg-white px-3 py-2 text-sm text-[#183247] focus:border-[#1677C8] focus:outline-none"
              />
            </label>
          </div>

          <label className="block text-xs">
            <span className="mb-1.5 block font-medium text-[#183247]/80">
              {t.medicationHistoryText}
            </span>
            <textarea
              rows={2}
              dir="auto"
              value={intake.medicationHistoryText}
              onChange={(e) => onUpdateIntake({ medicationHistoryText: e.target.value })}
              className="w-full rounded-lg border border-[#1677C8]/20 bg-white px-3 py-2 text-sm text-[#183247] focus:border-[#1677C8] focus:outline-none"
            />
          </label>

          <label className="block text-xs">
            <span className="mb-1.5 block font-medium text-[#183247]/80">{t.labResultsText}</span>
            <textarea
              rows={2}
              dir="auto"
              value={intake.labResultsText}
              onChange={(e) => onUpdateIntake({ labResultsText: e.target.value })}
              className="w-full rounded-lg border border-[#1677C8]/20 bg-white px-3 py-2 text-sm text-[#183247] focus:border-[#1677C8] focus:outline-none"
            />
          </label>
        </div>

        {/* Right / End column: Single-Area SOAP Note Input + Auto-Extract + Observations + Attachments */}
        <div className="clinical-surface rounded-2xl p-6 lg:col-span-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1677C8]/12 pb-3">
            <span className="text-sm font-bold text-[#183247]">{t.rawNotes}</span>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-[#183247] cursor-pointer">
              <input
                type="checkbox"
                checked={autoExtract}
                onChange={(e) => onToggleAutoExtract(e.target.checked)}
                className="h-4 w-4 accent-[#1677C8]"
              />
              <span>{t.autoExtractLabel}</span>
            </label>
          </div>

          {analyzing && autoExtract && !transcribingScribe && !structuringScribe && (
            <div className="flex items-center gap-2 rounded-lg bg-[#EFF7FC] px-3 py-2 text-xs font-medium text-[#1677C8]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>{t.autoExtractingBadge}</span>
            </div>
          )}

          <MedicalScribeBar
            lang={lang}
            scribe={
              intake.scribe || {
                mode: 'ambient_dialogue',
                criteriaPreset: 'standard_soap_meds_red_flags',
                customCriteriaNotes: '',
                rawTranscript: '',
                detectedLanguage: '',
                durationSeconds: 0,
                segments: [],
                redFlags: [],
              }
            }
            groqConfigured={groqConfigured}
            transcribing={transcribingScribe}
            structuring={structuringScribe}
            scribeError={scribeError}
            onUpdateScribe={onUpdateScribe}
            onTranscribeAndStructure={onTranscribeAndStructure}
            onRestructureTranscript={onRestructureTranscript}
          />

          <label className="block text-xs">
            <textarea
              rows={13}
              dir="auto"
              placeholder={t.rawNotesPlaceholder}
              value={intake.rawNotes}
              onChange={(e) => onUpdateIntake({ rawNotes: e.target.value })}
              className="w-full rounded-xl border border-[#1677C8]/25 bg-white p-3.5 text-sm leading-relaxed text-[#183247] focus:border-[#1677C8] focus:outline-none"
            />
          </label>

          <label className="block text-xs">
            <span className="mb-1.5 block font-medium text-[#183247]/80">
              {t.clinicalObservations}
            </span>
            <textarea
              rows={3}
              dir="auto"
              value={intake.clinicalObservations}
              onChange={(e) => onUpdateIntake({ clinicalObservations: e.target.value })}
              className="w-full rounded-lg border border-[#1677C8]/20 bg-white px-3 py-2 text-sm text-[#183247] focus:border-[#1677C8] focus:outline-none"
            />
          </label>

          <label className="flex items-center gap-2.5 rounded-lg border border-[#1677C8]/15 bg-[#EFF7FC]/55 px-3 py-2 text-xs font-medium text-[#183247] cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(intake.encounterWithoutExam)}
              onChange={(e) => onUpdateIntake({ encounterWithoutExam: e.target.checked })}
              className="h-4 w-4 accent-[#1677C8]"
            />
            <span>{t.encounterWithoutExamLabel}</span>
          </label>

          {/* Optional Attachments */}
          <div className="rounded-xl border border-dashed border-[#1677C8]/30 bg-[#EFF7FC]/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-[#183247]">{t.attachmentsLabel}</p>
                <p className="mt-0.5 text-[11px] text-[#183247]/65">{t.attachmentsHint}</p>
              </div>
              <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#1677C8]/25 bg-white px-3 py-1.5 text-xs font-semibold text-[#1677C8] hover:bg-[#EFF7FC] cursor-pointer">
                <Paperclip className="h-3.5 w-3.5" />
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
              <ul className="mt-3 divide-y divide-[#1677C8]/10 border-t border-[#1677C8]/15 pt-2">
                {intake.attachments.map((att) => (
                  <li key={att.id} className="flex items-center justify-between py-1.5 text-xs">
                    <span className="flex items-center gap-2 text-[#183247]" dir="ltr">
                      <FileText className="h-3.5 w-3.5 text-[#1677C8]" />
                      <span>{att.name}</span>
                      <span className="font-mono tabular-nums text-[11px] text-[#183247]/55">
                        ({Math.ceil(att.sizeBytes / 1024)} KB)
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => removeAttachment(att.id)}
                      className="text-[#D9534F] hover:opacity-80 cursor-pointer"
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
      </section>

      {/* Post-Analysis Structured Output & Raw Source Comparison */}
      {(analyzing || structuringScribe) && (
        <section className="clinical-surface rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-3 text-sm font-semibold text-[#1677C8]">
            <Loader2 className="h-5 w-5 animate-spin" />
            <span>{t.analyzingBtn}</span>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            <div className="h-24 animate-pulse rounded-xl bg-[#56B4E9]/15" />
            <div className="h-24 animate-pulse rounded-xl bg-[#56B4E9]/15" />
            <div className="h-24 animate-pulse rounded-xl bg-[#56B4E9]/15" />
          </div>
        </section>
      )}

      {!analyzing && structured && (
        <section className="clinical-surface rounded-2xl p-6 space-y-6">
          {/* Dynamic Specialty Detection Header */}
          <div className="flex flex-col gap-4 border-b border-[#1677C8]/15 pb-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-medium text-[#1677C8]">
                <Stethoscope className="h-4 w-4" />
                <span>{t.detectedSpecialtyLabel}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {Math.round(structured.specialty.confidenceScore * 100)}%
                </span>
                <span aria-hidden="true">·</span>
                <span>{structured.aiProviderUsed}</span>
              </div>

              <h2 className="text-xl font-bold text-[#183247]" dir="auto">
                {structured.specialty.clinicianOverrideSpecialty
                  ? `${structured.specialty.clinicianOverrideSpecialty} (${lang === 'ar' ? 'تحديد يدوي' : 'Clinician Override'})`
                  : lang === 'ar'
                    ? `${structured.specialty.primarySpecialtyAr} — ${structured.specialty.primarySpecialtyEn}`
                    : `${structured.specialty.primarySpecialtyEn} — ${structured.specialty.primarySpecialtyAr}`}
              </h2>

              {structured.specialty.secondarySpecialties.length > 0 && (
                <p className="text-xs text-[#183247]/70" dir="auto">
                  {t.secondarySpecialtiesLabel}:{' '}
                  {structured.specialty.secondarySpecialties
                    .map((s) => (lang === 'ar' ? s.nameAr : s.nameEn))
                    .join(' · ')}
                </p>
              )}

              <p className="text-xs text-[#183247]/75" dir="auto">
                {lang === 'ar'
                  ? structured.specialty.rationaleAr
                  : structured.specialty.rationaleEn}
              </p>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <label className="text-xs">
                <span className="mb-1 block font-medium text-[#183247]/75">
                  {t.specialtyOverrideLabel}
                </span>
                <input
                  type="text"
                  dir="auto"
                  placeholder={lang === 'ar' ? 'أدخل تخصصاً بديلاً...' : 'Override specialty...'}
                  value={structured.specialty.clinicianOverrideSpecialty}
                  onChange={(e) => onOverrideSpecialty(e.target.value)}
                  className="rounded-lg border border-[#1677C8]/25 bg-white px-3 py-1.5 text-xs text-[#183247] focus:border-[#1677C8] focus:outline-none"
                />
              </label>

              <button
                type="button"
                onClick={onGoToAudit}
                className="inline-flex items-center gap-2 rounded-lg bg-[#239B75] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1D8262] whitespace-nowrap cursor-pointer"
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

          {structured.specialty.isAmbiguous && (
            <div className="flex items-start gap-2.5 rounded-xl border border-[#E5A23B]/40 bg-[#E5A23B]/10 p-3.5 text-xs text-[#183247]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#E5A23B]" />
              <div>
                <p className="font-semibold">{t.uncertaintyWarningTitle}</p>
                <p className="mt-0.5 text-[#183247]/80" dir="auto">
                  {lang === 'ar'
                    ? structured.specialty.uncertaintyNoteAr
                    : structured.specialty.uncertaintyNoteEn}
                </p>
              </div>
            </div>
          )}

          {/* Comparison Switcher: Raw Input vs Structured Output */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h3 className="text-base font-bold text-[#183247]">{t.rawVsStructuredTitle}</h3>
            <div className="flex items-center gap-1 rounded-lg bg-[#EFF7FC] p-1 text-xs">
              <button
                type="button"
                onClick={() => setComparisonView('split')}
                className={`rounded-md px-3 py-1 font-medium transition-colors cursor-pointer ${
                  comparisonView === 'split'
                    ? 'bg-white text-[#1677C8] shadow-xs'
                    : 'text-[#183247]/70 hover:text-[#183247]'
                }`}
              >
                {lang === 'ar' ? 'عرض مقارن' : 'Side-by-Side'}
              </button>
              <button
                type="button"
                onClick={() => setComparisonView('raw')}
                className={`rounded-md px-3 py-1 font-medium transition-colors cursor-pointer ${
                  comparisonView === 'raw'
                    ? 'bg-white text-[#1677C8] shadow-xs'
                    : 'text-[#183247]/70 hover:text-[#183247]'
                }`}
              >
                {t.rawOriginalTab}
              </button>
              <button
                type="button"
                onClick={() => setComparisonView('structured')}
                className={`rounded-md px-3 py-1 font-medium transition-colors cursor-pointer ${
                  comparisonView === 'structured'
                    ? 'bg-white text-[#1677C8] shadow-xs'
                    : 'text-[#183247]/70 hover:text-[#183247]'
                }`}
              >
                {t.structuredOutputTab}
              </button>
            </div>
          </div>

          <div
            className={`grid gap-6 ${
              comparisonView === 'split' ? 'lg:grid-cols-12' : 'grid-cols-1'
            }`}
          >
            {/* Preserved Raw Source */}
            {comparisonView !== 'structured' && (
              <div
                className={`rounded-xl border border-[#1677C8]/15 bg-[#EFF7FC]/60 p-4 ${
                  comparisonView === 'split' ? 'lg:col-span-4' : ''
                }`}
              >
                <h4 className="text-xs font-bold text-[#183247]">{t.rawOriginalTab}</h4>
                <div className="mt-3 space-y-3 text-xs leading-relaxed text-[#183247]/85" dir="auto">
                  <div>
                    <span className="font-semibold text-[#183247]">{t.chiefComplaint}: </span>
                    <span>{intake.chiefComplaint || '—'}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-[#183247]">{t.vitalsText}: </span>
                    <span>{intake.vitalsText || '—'}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-[#183247]">{t.allergiesText}: </span>
                    <span>{intake.allergiesText || '—'}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-[#183247]">{t.medicationHistoryText}: </span>
                    <span>{intake.medicationHistoryText || '—'}</span>
                  </div>
                  {(soapInput.subjective ||
                    soapInput.objective ||
                    soapInput.assessment ||
                    soapInput.plan) && (
                    <div className="space-y-1.5 border-t border-[#1677C8]/15 pt-2">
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
                    <div className="border-t border-[#1677C8]/15 pt-2 whitespace-pre-wrap">
                      {intake.rawNotes}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Structured SOAP + Core + Specialty Fields */}
            {comparisonView !== 'raw' && (
              <div
                className={`space-y-6 ${comparisonView === 'split' ? 'lg:col-span-8' : ''}`}
              >
                {/* Editable SOAP Summary */}
                <div>
                  <h4 className="mb-3 text-sm font-bold text-[#183247]">{t.soapSummaryTitle}</h4>
                  <div className="grid gap-3 md:grid-cols-2">
                    {(['subjective', 'objective', 'assessment', 'plan'] as const).map((key) => (
                      <label key={key} className="block text-xs">
                        <span className="mb-1 block font-semibold uppercase tracking-wide text-[#1677C8]">
                          {key}
                        </span>
                        <textarea
                          rows={3}
                          dir="auto"
                          value={structured.soapSummary[key]}
                          onChange={(e) => onUpdateSoapField(key, e.target.value)}
                          className="w-full rounded-lg border border-[#1677C8]/20 bg-white p-2.5 text-xs leading-relaxed text-[#183247] focus:border-[#1677C8] focus:outline-none"
                        />
                      </label>
                    ))}
                  </div>
                </div>

                {/* Core Domains Table */}
                <div>
                  <h4 className="mb-2.5 text-sm font-bold text-[#183247]">{t.coreFieldsTitle}</h4>
                  <div className="overflow-hidden rounded-xl border border-[#1677C8]/15 bg-white">
                    <table className="w-full text-start text-xs">
                      <thead className="border-b border-[#1677C8]/12 bg-[#EFF7FC] text-[#183247]/70">
                        <tr>
                          <th className="px-3.5 py-2.5 font-semibold">
                            {lang === 'ar' ? 'العنصر السريري' : 'Clinical Domain'}
                          </th>
                          <th className="px-3.5 py-2.5 font-semibold">
                            {lang === 'ar' ? 'المحتوى الموثق' : 'Documented Content'}
                          </th>
                          <th className="px-3.5 py-2.5 font-semibold">
                            {lang === 'ar' ? 'مصدر المعلومة' : 'Provenance'}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1677C8]/10">
                        {structured.coreFields.map((field) => (
                          <tr key={field.id} className="hover:bg-[#EFF7FC]/40">
                            <td className="px-3.5 py-2.5 font-semibold text-[#183247] align-top">
                              {lang === 'ar' ? field.labelAr : field.labelEn}
                            </td>
                            <td className="px-3.5 py-2.5 text-[#183247]/85 align-top" dir="auto">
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
                    <h4 className="mb-2.5 text-sm font-bold text-[#183247]">
                      {t.specialtyFieldsTitle}
                    </h4>
                    <div className="grid gap-3 md:grid-cols-2">
                      {structured.specialtyFields.map((sf) => (
                        <div
                          key={sf.id}
                          className="rounded-xl border border-[#1677C8]/15 bg-white p-3.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#183247]">
                              {lang === 'ar' ? sf.labelAr : sf.labelEn}
                            </span>
                            <span className={`font-semibold ${PROVENANCE_STYLES[sf.provenance]}`}>
                              {t.provenance[sf.provenance]}
                            </span>
                          </div>
                          <p className="mt-1.5 text-[#183247]/80" dir="auto">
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
                      <div className="rounded-xl border border-[#E5A23B]/35 bg-[#E5A23B]/5 p-4 text-xs">
                        <h5 className="font-bold text-[#183247]">{t.ambiguousTitle}</h5>
                        <ul className="mt-2 list-disc space-y-1 ps-4 text-[#183247]/80" dir="auto">
                          {structured.ambiguousStatements.map((item, idx) => (
                            <li key={idx}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {structured.missingCriticalFields.length > 0 && (
                      <div className="rounded-xl border border-[#D9534F]/30 bg-[#D9534F]/5 p-4 text-xs">
                        <h5 className="font-bold text-[#183247]">{t.missingCriticalTitle}</h5>
                        <ul className="mt-2 list-disc space-y-1 ps-4 text-[#183247]/80" dir="auto">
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
        </section>
      )}
    </div>
  );
}
