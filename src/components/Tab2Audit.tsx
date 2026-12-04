import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  Loader2,
  Lock,
  Pill,
  RefreshCw,
  Search,
  ShieldAlert,
  Unlock,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { getUiCopy } from '../i18n/translations.ts';
import { lookupOpenFdaApi, searchIcd10Api } from '../services/apiClient.ts';
import type {
  AuditCheckResult,
  AuditId,
  AuditStatus,
  ClinicianRole,
  EncounterState,
  Icd10Suggestion,
  MedicationIntelligenceItem,
  UiLanguage,
} from '../types/clinical.ts';

interface Tab2AuditProps {
  lang: UiLanguage;
  role: ClinicianRole;
  encounter: EncounterState;
  auditing: boolean;
  batchConfirming: boolean;
  signing: boolean;
  searchingPubMed: boolean;
  errorMessage: string;
  onRunAudit: () => void;
  onBatchConfirmEvidence: () => void;
  onOverrideAudit: (auditId: AuditId, rationale: string) => void;
  onUpdateMedication: (medId: string, patch: Partial<MedicationIntelligenceItem>) => void;
  onUpdateIcd10: (icdId: string, patch: Partial<Icd10Suggestion>) => void;
  onAddIcd10: (item: Icd10Suggestion) => void;
  onSearchPubMed: (query: string) => void;
  onLockIdentity: (confirmedName: string, confirmedId: string) => void;
  onUnlockIdentity: () => void;
  onSignEncounter: () => void;
}

const STATUS_BADGE: Record<
  AuditStatus,
  { bg: string; text: string; border: string }
> = {
  PASS: {
    bg: 'bg-[#239B75]/10',
    text: 'text-[#239B75]',
    border: 'border-[#239B75]/35',
  },
  WARNING: {
    bg: 'bg-[#E5A23B]/12',
    text: 'text-[#B87714]',
    border: 'border-[#E5A23B]/40',
  },
  FAIL: {
    bg: 'bg-[#D9534F]/10',
    text: 'text-[#D9534F]',
    border: 'border-[#D9534F]/35',
  },
};

function StatusIcon({ status }: { status: AuditStatus }) {
  if (status === 'PASS') return <CheckCircle2 className="h-4 w-4 text-[#239B75]" />;
  if (status === 'WARNING') return <AlertTriangle className="h-4 w-4 text-[#E5A23B]" />;
  return <AlertCircle className="h-4 w-4 text-[#D9534F]" />;
}

export function Tab2Audit({
  lang,
  role,
  encounter,
  auditing,
  batchConfirming,
  signing,
  searchingPubMed,
  errorMessage,
  onRunAudit,
  onBatchConfirmEvidence,
  onOverrideAudit,
  onUpdateMedication,
  onUpdateIcd10,
  onAddIcd10,
  onSearchPubMed,
  onLockIdentity,
  onUnlockIdentity,
  onSignEncounter,
}: Tab2AuditProps) {
  const t = getUiCopy(lang);
  const { structured, audits, pubmed, identityLock, intake, signature } = encounter;

  const [overrideOpenId, setOverrideOpenId] = useState<AuditId | null>(null);
  const [overrideText, setOverrideText] = useState('');

  const [confirmNameInput, setConfirmNameInput] = useState(
    identityLock.confirmedName || intake.patientName || ''
  );
  const [confirmIdInput, setConfirmIdInput] = useState(
    identityLock.confirmedId || intake.patientId || ''
  );

  useEffect(() => {
    if (identityLock.locked) {
      setConfirmNameInput(identityLock.confirmedName);
      setConfirmIdInput(identityLock.confirmedId);
    } else {
      setConfirmNameInput(intake.patientName);
      setConfirmIdInput(intake.patientId);
    }
  }, [
    identityLock.locked,
    identityLock.confirmedName,
    identityLock.confirmedId,
    intake.patientName,
    intake.patientId,
  ]);

  const [medLookupLoadingId, setMedLookupLoadingId] = useState<string | null>(null);
  const [icdQuery, setIcdQuery] = useState('');
  const [icdSearching, setIcdSearching] = useState(false);
  const [icdResults, setIcdResults] = useState<Array<{ code: string; description: string }>>([]);
  const [icdMeta, setIcdMeta] = useState<{ source: string; version: string }>({
    source: 'NLM Clinical Table Search Service (ICD-10-CM)',
    version: 'ICD-10-CM (NLM v3)',
  });

  const [pubmedQueryInput, setPubmedQueryInput] = useState(pubmed.searchQuery || '');

  if (!structured) {
    return (
      <div className="clinical-surface rounded-2xl p-10 text-center">
        <ShieldAlert className="mx-auto h-8 w-8 text-[#1677C8]" />
        <h2 className="mt-3 text-lg font-bold text-[#183247]">{t.auditTabTitle}</h2>
        <p className="mt-2 text-sm text-[#183247]/70">{t.emptyWorkspaceHint}</p>
      </div>
    );
  }

  const handleMedicationRefresh = async (med: MedicationIntelligenceItem) => {
    setMedLookupLoadingId(med.id);
    try {
      const res = await lookupOpenFdaApi({
        brandOrTerm: med.brandName || med.originalEntry,
        innCandidate: med.innGenericName,
        encounterId: encounter.encounterId,
        role,
        clinicianName: intake.clinicianName,
      });
      const first = res.candidates[0];
      const distinctGenerics = new Set(
        res.candidates.map((c) => c.genericName.toLowerCase()).filter(Boolean)
      );
      onUpdateMedication(med.id, {
        openFdaCandidates: res.candidates,
        selectedCandidateSetId: first?.setId,
        openFdaQueryUrl: res.queryUrl,
        source: res.source,
        retrievalDate: res.retrievalDate,
        brandName: med.brandName || first?.brandName || '',
        innGenericName: med.innGenericName || first?.genericName || '',
        activeIngredients: first?.activeIngredients || med.activeIngredients,
        strength: first?.strength || med.strength,
        dosageForm: first?.dosageForm || med.dosageForm,
        route: first?.route || med.route,
        isAmbiguousBrand: distinctGenerics.size > 1,
        regulatoryInfo: first
          ? {
              warnings: first.warnings,
              contraindications: first.contraindications,
              adverseReactions: first.adverseReactions,
              drugInteractions: first.drugInteractions,
              indicationsAndUsage: first.indicationsAndUsage || [],
            }
          : med.regulatoryInfo,
        verificationStatus: res.serviceError
          ? 'service_unavailable'
          : res.candidates.length === 0
            ? 'inn_resolved_no_fda_match'
            : distinctGenerics.size > 1
              ? 'ambiguous_needs_review'
              : 'verified_openfda',
      });
    } finally {
      setMedLookupLoadingId(null);
    }
  };

  const handleIcdSearch = async () => {
    if (!icdQuery.trim()) return;
    setIcdSearching(true);
    try {
      const res = await searchIcd10Api({
        terms: icdQuery.trim(),
        role,
        clinicianName: intake.clinicianName,
      });
      setIcdResults(res.matches);
      setIcdMeta({ source: res.source, version: res.codingSystemVersion });
    } finally {
      setIcdSearching(false);
    }
  };

  // Judge Gate evaluation
  const nameMatches =
    Boolean(intake.patientName.trim()) &&
    identityLock.locked &&
    identityLock.confirmedName.trim() === intake.patientName.trim();
  const idMatches =
    Boolean(intake.patientId.trim()) &&
    identityLock.locked &&
    identityLock.confirmedId.trim() === intake.patientId.trim();

  const hasAllFourAudits = audits.length === 4;
  const unresolvedFailAudits = audits.filter((a) => a.status === 'FAIL');
  const unresolvedWarnAudits = audits.filter(
    (a) => a.status === 'WARNING' && !a.override?.rationale?.trim()
  );
  const canAttendingSign = role === 'attending';

  const blockers: string[] = [];
  if (!canAttendingSign) {
    blockers.push(
      lang === 'ar'
        ? 'الدور الحالي لا يملك صلاحية التوقيع النهائي (يتطلب طبيباً معالجاً).'
        : 'Current role lacks final signing permission (Attending Clinician required).'
    );
  }
  if (!nameMatches || !idMatches) {
    blockers.push(
      lang === 'ar'
        ? 'بوابة قفل الاسم والرقم التعريفي غير مؤكدة أو لا تطابق سجل الاستقبال.'
        : 'Name/ID Lock Judge Gate is not confirmed or mismatches intake.'
    );
  }
  if (!hasAllFourAudits) {
    blockers.push(
      lang === 'ar'
        ? 'يلزم تشغيل التدقيق الرباعي الكامل قبل التوقيع.'
        : 'All four principal audits must be executed before signing.'
    );
  }
  if (unresolvedFailAudits.length > 0) {
    blockers.push(
      lang === 'ar'
        ? `توجد حالات فشل حرجة (FAIL) غير محلولة: ${unresolvedFailAudits.map((a) => a.titleAr).join('، ')}`
        : `Unresolved FAIL audits blocking sign-off: ${unresolvedFailAudits.map((a) => a.titleEn).join(', ')}`
    );
  }
  if (unresolvedWarnAudits.length > 0) {
    blockers.push(
      lang === 'ar'
        ? `توجد تحذيرات (WARNING) تتطلب التصحيح أو توثيق مبرر التجاوز: ${unresolvedWarnAudits.map((a) => a.titleAr).join('، ')}`
        : `Warnings require correction or documented override rationale: ${unresolvedWarnAudits.map((a) => a.titleEn).join(', ')}`
    );
  }

  const canSignNow = blockers.length === 0;

  return (
    <div className="space-y-6">
      {/* Header & Refresh Audit Trigger */}
      <section className="clinical-surface rounded-2xl p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="text-2xl font-bold text-[#183247]">{t.auditTabTitle}</h1>
            <p className="mt-1 text-sm text-[#183247]/75">{t.auditTabSubtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onBatchConfirmEvidence}
              disabled={batchConfirming || auditing}
              className="inline-flex items-center gap-2 rounded-lg border border-[#239B75]/35 bg-[#239B75]/10 px-4 py-2 text-xs font-semibold text-[#239B75] transition-colors hover:bg-[#239B75]/15 disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              {batchConfirming ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              <span>
                {lang === 'ar'
                  ? 'تأكيد OpenFDA للأدوية واعتماد رموز ICD-10'
                  : 'Confirm OpenFDA Brand-to-INN & Approve Validated ICD-10'}
              </span>
            </button>

            <button
              type="button"
              onClick={onRunAudit}
              disabled={auditing || batchConfirming}
              className="inline-flex items-center gap-2 rounded-lg bg-[#1677C8] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1262A7] disabled:opacity-60 whitespace-nowrap cursor-pointer"
            >
              {auditing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="h-4 w-4" />
              )}
              <span>{auditing ? t.runningAuditBtn : t.runAuditBtn}</span>
            </button>
          </div>
        </div>

        {signature?.invalidatedReason && !signature.signed && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-[#E5A23B]/45 bg-[#E5A23B]/10 px-4 py-3 text-xs font-medium text-[#183247]">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#E5A23B]" />
            <span>{t.signatureInvalidatedAlert}</span>
          </div>
        )}

        {errorMessage && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-[#D9534F]/35 bg-[#D9534F]/10 px-4 py-3 text-xs font-medium text-[#D9534F]">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}
      </section>

      {/* Four Principal Audits Grid */}
      <section className="grid gap-4 md:grid-cols-2">
        {audits.map((audit: AuditCheckResult) => {
          const style = STATUS_BADGE[audit.status];
          return (
            <article key={audit.id} className="clinical-surface rounded-2xl p-5 space-y-3.5">
              <div className="flex items-start justify-between gap-3">
                <h2 className="text-sm font-bold text-[#183247]">
                  {lang === 'ar' ? audit.titleAr : audit.titleEn}
                </h2>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-bold whitespace-nowrap shrink-0 ${style.bg} ${style.text} ${style.border}`}
                >
                  <StatusIcon status={audit.status} />
                  <span>{audit.status}</span>
                </span>
              </div>

              <div className="space-y-2 text-xs">
                <div>
                  <p className="font-semibold text-[#183247]/80">
                    {lang === 'ar' ? 'النتائج:' : 'Findings:'}
                  </p>
                  <ul className="mt-1 list-disc space-y-1 ps-4 text-[#183247]/85" dir="auto">
                    {audit.findings.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                </div>

                {audit.supportingEvidence.length > 0 && (
                  <div>
                    <p className="font-semibold text-[#183247]/80">
                      {lang === 'ar' ? 'الأدلة الداعمة:' : 'Supporting Evidence:'}
                    </p>
                    <ul className="mt-1 list-disc space-y-1 ps-4 text-[#183247]/70" dir="auto">
                      {audit.supportingEvidence.map((ev, i) => (
                        <li key={i}>{ev}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="border-t border-[#1677C8]/12 pt-2.5">
                  <p className="text-[#183247]/80" dir="auto">
                    <span className="font-semibold text-[#183247]">
                      {lang === 'ar' ? 'التصحيح الموصى به: ' : 'Recommended Correction: '}
                    </span>
                    {audit.recommendedCorrection}
                  </p>
                  <p className="mt-1 text-[#1677C8] font-medium" dir="auto">
                    {lang === 'ar' ? 'الإجراء المطلوب: ' : 'Clinician Action: '}
                    {audit.clinicianActionRequired}
                  </p>
                </div>

                {/* Warning Override Workflow */}
                {audit.status === 'WARNING' && (
                  <div className="pt-2">
                    {audit.override ? (
                      <div className="rounded-lg border border-[#239B75]/30 bg-[#239B75]/5 p-2.5 text-[11px] text-[#183247]">
                        <p className="font-semibold text-[#239B75]">
                          {lang === 'ar'
                            ? 'تم توثيق تجاوز التحذير في سجل التدقيق'
                            : 'Warning Override Recorded'}
                        </p>
                        <p className="mt-0.5" dir="auto">
                          {audit.override.rationale}
                        </p>
                        <p className="mt-1 font-mono tabular-nums text-[10px] text-[#183247]/60" dir="ltr">
                          {audit.override.clinicianName} ({audit.override.clinicianRole}) ·{' '}
                          {new Date(audit.override.timestamp).toLocaleString()}
                        </p>
                      </div>
                    ) : overrideOpenId === audit.id ? (
                      <div className="space-y-2 rounded-lg border border-[#E5A23B]/40 bg-[#EFF7FC] p-3">
                        <textarea
                          rows={2}
                          dir="auto"
                          placeholder={t.overridePlaceholder}
                          value={overrideText}
                          onChange={(e) => setOverrideText(e.target.value)}
                          className="w-full rounded-md border border-[#1677C8]/25 bg-white p-2 text-xs focus:border-[#1677C8] focus:outline-none"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              if (!overrideText.trim()) return;
                              onOverrideAudit(audit.id, overrideText.trim());
                              setOverrideText('');
                              setOverrideOpenId(null);
                            }}
                            className="rounded-md bg-[#1677C8] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                          >
                            {t.saveOverrideBtn}
                          </button>
                          <button
                            type="button"
                            onClick={() => setOverrideOpenId(null)}
                            className="text-xs text-[#183247]/70 hover:underline cursor-pointer"
                          >
                            {t.closeBtn}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setOverrideOpenId(audit.id);
                          setOverrideText('');
                        }}
                        className="rounded-md border border-[#E5A23B]/45 bg-[#E5A23B]/10 px-3 py-1 text-xs font-semibold text-[#9A630E] hover:bg-[#E5A23B]/20 cursor-pointer"
                      >
                        {t.overrideWarningBtn}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </section>

      {/* Medication Intelligence: Brand-to-INN + OpenFDA */}
      <section className="clinical-surface rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1677C8]/12 pb-3">
          <div className="flex items-center gap-2">
            <Pill className="h-5 w-5 text-[#1677C8]" />
            <h2 className="text-base font-bold text-[#183247]">{t.medicationsTitle}</h2>
          </div>
          <span className="text-xs text-[#183247]/65">
            {lang === 'ar'
              ? 'مصدر البيانات التنظيمية: OpenFDA REST / MCP — لا يستبدل الترخيص المحلي لهيئة الدواء المصرية'
              : 'Regulatory Source: OpenFDA REST / MCP — Distinct from local Egyptian Drug Authority (EDA) authorization'}
          </span>
        </div>

        {structured.medications.length === 0 ? (
          <p className="text-xs text-[#183247]/65">
            {lang === 'ar'
              ? 'لم يتم رصد أدوية في ملاحظات الاستقبال الحالية.'
              : 'No medications extracted from the current clinical intake.'}
          </p>
        ) : (
          <div className="space-y-4">
            {structured.medications.map((med) => {
              const selectedCand =
                med.openFdaCandidates.find((c) => c.setId === med.selectedCandidateSetId) ||
                med.openFdaCandidates[0];
              return (
                <div
                  key={med.id}
                  className="rounded-xl border border-[#1677C8]/18 bg-white p-4 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-[#183247]" dir="auto">
                          {med.originalEntry}
                        </span>
                        {med.enteredDoseOrRegimen && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-[#1677C8]" dir="auto">
                              {med.enteredDoseOrRegimen}
                            </span>
                          </>
                        )}
                      </div>
                      <p className="mt-1 text-[#183247]/70" dir="auto">
                        Brand: <strong>{med.brandName || '—'}</strong> · INN:{' '}
                        <strong>{med.innGenericName || '—'}</strong> · Active:{' '}
                        <strong>{med.activeIngredients.join(', ') || '—'}</strong>
                      </p>
                      <p className="mt-0.5 text-[#183247]/65" dir="ltr">
                        Strength: {med.strength || '—'} · Form: {med.dosageForm || '—'} · Route:{' '}
                        {med.route || '—'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleMedicationRefresh(med)}
                        disabled={medLookupLoadingId === med.id}
                        className="inline-flex items-center gap-1 rounded-md border border-[#1677C8]/25 px-2.5 py-1 font-medium text-[#1677C8] hover:bg-[#EFF7FC] cursor-pointer"
                      >
                        {medLookupLoadingId === med.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" />
                        )}
                        <span>OpenFDA</span>
                      </button>

                      <label className="inline-flex items-center gap-1.5 rounded-md border border-[#239B75]/35 bg-[#239B75]/5 px-2.5 py-1 font-semibold text-[#239B75] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={med.clinicianVerified}
                          onChange={(e) =>
                            onUpdateMedication(med.id, { clinicianVerified: e.target.checked })
                          }
                          className="accent-[#239B75]"
                        />
                        <span>
                          {lang === 'ar'
                            ? 'تأكيد مطابقة Brand-to-INN'
                            : 'Confirm Brand-to-INN Mapping'}
                        </span>
                      </label>
                    </div>
                  </div>

                  {/* Multiple OpenFDA Candidates Disambiguation */}
                  {med.openFdaCandidates.length > 1 && (
                    <div className="rounded-lg border border-[#E5A23B]/40 bg-[#E5A23B]/8 p-2.5">
                      <label className="block font-semibold text-[#183247]">
                        <span className="mb-1 block">
                          {lang === 'ar'
                            ? 'تعددت مطابقات OpenFDA — اختر المستحضر المطابق:'
                            : 'Multiple OpenFDA products matched — select exact formulation:'}
                        </span>
                        <select
                          value={selectedCand?.setId || ''}
                          onChange={(e) => {
                            const chosen = med.openFdaCandidates.find(
                              (c) => c.setId === e.target.value
                            );
                            if (!chosen) return;
                            onUpdateMedication(med.id, {
                              selectedCandidateSetId: chosen.setId,
                              innGenericName: chosen.genericName || med.innGenericName,
                              activeIngredients: chosen.activeIngredients,
                              strength: chosen.strength,
                              dosageForm: chosen.dosageForm,
                              route: chosen.route,
                              regulatoryInfo: {
                                warnings: chosen.warnings,
                                contraindications: chosen.contraindications,
                                adverseReactions: chosen.adverseReactions,
                                drugInteractions: chosen.drugInteractions,
                                indicationsAndUsage: chosen.indicationsAndUsage || [],
                              },
                            });
                          }}
                          className="w-full rounded-md border border-[#1677C8]/25 bg-white px-2.5 py-1.5 text-xs"
                        >
                          {med.openFdaCandidates.map((c) => (
                            <option key={c.setId} value={c.setId}>
                              {`${c.brandName || 'Generic'} | INN: ${c.genericName || '—'} | ${c.dosageForm || '—'} | ${c.manufacturer || '—'}`}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}

                  {med.isAmbiguousBrand && med.ambiguousNote && (
                    <p className="text-[#B87714] font-medium" dir="auto">
                      {med.ambiguousNote}
                    </p>
                  )}

                  {/* Regulatory Indications, Warnings & Interactions */}
                  {(med.regulatoryInfo.indicationsAndUsage?.length > 0 ||
                    med.regulatoryInfo.warnings.length > 0 ||
                    med.regulatoryInfo.contraindications.length > 0 ||
                    med.regulatoryInfo.drugInteractions.length > 0) && (
                    <div className="grid gap-2.5 rounded-lg bg-[#EFF7FC]/75 p-3 md:grid-cols-2 text-[11px]">
                      <div>
                        <p className="font-bold text-[#239B75]">FDA Indications & Usage</p>
                        <p className="mt-1 text-[#183247]/80" dir="ltr">
                          {med.regulatoryInfo.indicationsAndUsage?.[0] ||
                            'Not listed in summary.'}
                        </p>
                      </div>
                      <div>
                        <p className="font-bold text-[#D9534F]">Warnings</p>
                        <p className="mt-1 text-[#183247]/80" dir="ltr">
                          {med.regulatoryInfo.warnings[0] || 'None extracted in summary.'}
                        </p>
                      </div>
                      <div>
                        <p className="font-bold text-[#B87714]">Contraindications</p>
                        <p className="mt-1 text-[#183247]/80" dir="ltr">
                          {med.regulatoryInfo.contraindications[0] || 'None extracted in summary.'}
                        </p>
                      </div>
                      <div>
                        <p className="font-bold text-[#1677C8]">Drug Interactions</p>
                        <p className="mt-1 text-[#183247]/80" dir="ltr">
                          {med.regulatoryInfo.drugInteractions[0] || 'None extracted in summary.'}
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#183247]/60">
                    <span className="flex flex-wrap items-center gap-1.5" dir="ltr">
                      <span>{med.source}</span>
                      <span>·</span>
                      <span>
                        Retrieved{' '}
                        <span className="font-mono tabular-nums">
                          {new Date(med.retrievalDate).toLocaleString()}
                        </span>
                      </span>
                      <span>·</span>
                      <span>Status: {med.verificationStatus}</span>
                      {med.openFdaQueryUrl && (
                        <>
                          <span>·</span>
                          <a
                            href={med.openFdaQueryUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-0.5 font-medium text-[#1677C8] hover:underline"
                          >
                            <span>FDA JSON</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </>
                      )}
                    </span>
                    <span>{med.egyptianAuthorizationNote}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ICD-10 Diagnostic Mapping (NLM ClinicalTables) */}
      <section className="clinical-surface rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1677C8]/12 pb-3">
          <h2 className="text-base font-bold text-[#183247]">{t.icd10Title}</h2>
          <span className="text-xs text-[#183247]/65">
            {icdMeta.version} · {icdMeta.source}
          </span>
        </div>

        {/* Manual NLM ICD-10 Search */}
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            dir="ltr"
            placeholder={t.icdSearchPlaceholder}
            value={icdQuery}
            onChange={(e) => setIcdQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleIcdSearch();
            }}
            className="flex-1 min-w-[240px] rounded-lg border border-[#1677C8]/25 bg-white px-3 py-1.5 text-xs text-[#183247] focus:border-[#1677C8] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void handleIcdSearch()}
            disabled={icdSearching}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1677C8] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1262A7] cursor-pointer"
          >
            {icdSearching ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Search className="h-3.5 w-3.5" />
            )}
            <span>{t.icdSearchBtn}</span>
          </button>
        </div>

        {icdResults.length > 0 && (
          <div className="rounded-xl border border-[#1677C8]/20 bg-[#EFF7FC]/75 p-3 text-xs space-y-1.5">
            <p className="font-semibold text-[#183247]">
              {lang === 'ar'
                ? 'نتائج قاعدة NLM ICD-10-CM (اضغط للإضافة):'
                : 'NLM ICD-10-CM Matches (Click to Add):'}
            </p>
            <div className="flex flex-wrap gap-2">
              {icdResults.map((match) => (
                <button
                  key={match.code}
                  type="button"
                  onClick={() => {
                    onAddIcd10({
                      id: `icd_manual_${Date.now()}_${match.code}`,
                      code: match.code,
                      description: match.description,
                      diagnosisStatus: 'confirmed',
                      insufficientDocumentation: false,
                      documentationGapNote: '',
                      codingSystemVersion: icdMeta.version,
                      dataSource: icdMeta.source,
                      validatedAgainstRegistry: true,
                      clinicianConfirmed: true,
                      rationale: 'Added manually via NLM ClinicalTables search.',
                    });
                    setIcdResults([]);
                    setIcdQuery('');
                  }}
                  className="rounded-md border border-[#1677C8]/25 bg-white px-2.5 py-1 text-left hover:border-[#1677C8] cursor-pointer"
                  dir="ltr"
                >
                  <span className="font-mono font-bold text-[#1677C8]">{match.code}</span>{' '}
                  <span className="text-[#183247]">{match.description}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="overflow-hidden rounded-xl border border-[#1677C8]/15 bg-white">
          <table className="w-full text-start text-xs">
            <thead className="border-b border-[#1677C8]/12 bg-[#EFF7FC] text-[#183247]/70">
              <tr>
                <th className="px-3.5 py-2.5 font-semibold">ICD-10-CM</th>
                <th className="px-3.5 py-2.5 font-semibold">
                  {lang === 'ar' ? 'الوصف التشخيصي' : 'Diagnosis Description'}
                </th>
                <th className="px-3.5 py-2.5 font-semibold">
                  {lang === 'ar' ? 'الحالة' : 'Certainty'}
                </th>
                <th className="px-3.5 py-2.5 font-semibold">
                  {lang === 'ar' ? 'اعتماد الطبيب' : 'Clinician Confirmation'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1677C8]/10">
              {structured.icd10Suggestions.map((item) => (
                <tr key={item.id} className="hover:bg-[#EFF7FC]/40">
                  <td className="px-3.5 py-2.5 font-mono font-bold text-[#1677C8] whitespace-nowrap" dir="ltr">
                    {item.code}
                  </td>
                  <td className="px-3.5 py-2.5 text-[#183247]">
                    <p dir="ltr">{item.description}</p>
                    {item.insufficientDocumentation && (
                      <p className="mt-1 text-[11px] font-medium text-[#B87714]" dir="auto">
                        {item.documentationGapNote || 'Insufficient documentation flagged.'}
                      </p>
                    )}
                  </td>
                  <td className="px-3.5 py-2.5 whitespace-nowrap">
                    <select
                      value={item.diagnosisStatus}
                      onChange={(e) =>
                        onUpdateIcd10(item.id, {
                          diagnosisStatus: e.target.value as 'confirmed' | 'suspected',
                        })
                      }
                      className="rounded-md border border-[#1677C8]/25 bg-white px-2 py-1 text-xs"
                    >
                      <option value="confirmed">
                        {lang === 'ar' ? 'مؤكد' : 'Confirmed'}
                      </option>
                      <option value="suspected">
                        {lang === 'ar' ? 'مشتبه به' : 'Suspected'}
                      </option>
                    </select>
                  </td>
                  <td className="px-3.5 py-2.5 whitespace-nowrap">
                    <label className="inline-flex items-center gap-1.5 font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={item.clinicianConfirmed}
                        onChange={(e) =>
                          onUpdateIcd10(item.id, { clinicianConfirmed: e.target.checked })
                        }
                        className="accent-[#239B75]"
                      />
                      <span>
                        {item.clinicianConfirmed
                          ? lang === 'ar'
                            ? 'معتمد من الطبيب'
                            : 'Approved'
                          : lang === 'ar'
                            ? 'اعتماد الرمز'
                            : 'Approve Code'}
                      </span>
                    </label>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* PubMed Live Evidence Panel */}
      <section className="clinical-surface rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1677C8]/12 pb-3">
          <div className="flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-[#1677C8]" />
            <h2 className="text-base font-bold text-[#183247]">{t.pubmedSectionTitle}</h2>
          </div>
          {pubmed.retrievalDate && (
            <span className="font-mono tabular-nums text-[11px] text-[#183247]/65" dir="ltr">
              {pubmed.source} · {new Date(pubmed.retrievalDate).toLocaleString()}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            dir="ltr"
            placeholder={t.pubmedSearchPlaceholder}
            value={pubmedQueryInput}
            onChange={(e) => setPubmedQueryInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onSearchPubMed(pubmedQueryInput);
            }}
            className="flex-1 min-w-[240px] rounded-lg border border-[#1677C8]/25 bg-white px-3 py-1.5 text-xs text-[#183247] focus:border-[#1677C8] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => onSearchPubMed(pubmedQueryInput)}
            disabled={searchingPubMed}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1677C8] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1262A7] cursor-pointer"
          >
            {searchingPubMed ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Search className="h-3.5 w-3.5" />
            )}
            <span>{t.pubmedSearchBtn}</span>
          </button>
        </div>

        {(pubmed.aiInterpretationEn || pubmed.aiInterpretationAr) && (
          <div className="rounded-xl border border-[#56B4E9]/35 bg-[#EFF7FC] p-3.5 text-xs">
            <p className="font-bold text-[#1677C8]">{t.pubmedAiBadge}</p>
            <p className="mt-1 leading-relaxed text-[#183247]" dir="auto">
              {lang === 'ar' ? pubmed.aiInterpretationAr : pubmed.aiInterpretationEn}
            </p>
          </div>
        )}

        {pubmed.status === 'service_unavailable' && (
          <p className="text-xs text-[#D9534F]">
            {pubmed.errorMessage || 'PubMed E-utilities temporarily unavailable.'}
          </p>
        )}

        {pubmed.status === 'no_results' && (
          <p className="text-xs text-[#183247]/70">
            {lang === 'ar'
              ? 'لم يتم العثور على نتائج مطابقة في PubMed لهذا الاستعلام.'
              : 'No matching PubMed articles found for this query.'}
          </p>
        )}

        {pubmed.citations.length > 0 && (
          <div className="space-y-3">
            <p className="text-xs font-semibold text-[#239B75]">{t.pubmedEvidenceBadge}</p>
            {pubmed.citations.map((cit) => (
              <article
                key={cit.pmid}
                className="rounded-xl border border-[#1677C8]/15 bg-white p-4 text-xs space-y-1.5"
                dir="ltr"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="font-bold text-[#183247] leading-snug">{cit.title}</h3>
                  <a
                    href={cit.pubmedUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono font-semibold text-[#1677C8] hover:underline whitespace-nowrap shrink-0"
                  >
                    <span>PMID {cit.pmid}</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <p className="text-[#183247]/70">
                  {cit.authors.join(', ') || 'Authors unlisted'} · <em>{cit.journal}</em> ·{' '}
                  <span className="font-mono tabular-nums">{cit.pubYear}</span>
                  {cit.studyTypeHint ? ` · ${cit.studyTypeHint}` : ''}
                </p>
                {cit.abstractText && (
                  <p className="pt-1 text-[#183247]/80 leading-relaxed">{cit.abstractText}</p>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      {/* NAME/ID LOCK — JUDGE GATE */}
      <section className="clinical-surface rounded-2xl border-2 border-[#1677C8]/30 p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#1677C8]/15 pb-4">
          <div className="flex items-start gap-3">
            {identityLock.locked && nameMatches && idMatches ? (
              <Lock className="mt-0.5 h-6 w-6 text-[#239B75]" />
            ) : (
              <Unlock className="mt-0.5 h-6 w-6 text-[#E5A23B]" />
            )}
            <div>
              <h2 className="text-lg font-bold text-[#183247]">{t.judgeGateTitle}</h2>
              <p className="mt-1 text-xs text-[#183247]/75">{t.judgeGateDesc}</p>
            </div>
          </div>

          <div className="rounded-xl bg-[#EFF7FC] px-4 py-2.5 text-xs">
            <p className="text-[#183247]/65">
              {lang === 'ar' ? 'المريض المسجل في الاستقبال' : 'Intake Target Identity'}
            </p>
            <p className="mt-0.5 font-bold text-[#183247]" dir="auto">
              {intake.patientName || '—'} ·{' '}
              <span className="font-mono tabular-nums" dir="ltr">
                {intake.patientId || '—'}
              </span>
            </p>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <label className="block text-xs">
            <span className="mb-1.5 block font-semibold text-[#183247]">
              {t.confirmPatientNameLabel}
            </span>
            <input
              type="text"
              dir="auto"
              disabled={identityLock.locked}
              value={confirmNameInput}
              onChange={(e) => setConfirmNameInput(e.target.value)}
              className="w-full rounded-lg border border-[#1677C8]/25 bg-white px-3 py-2 text-sm text-[#183247] disabled:bg-[#EFF7FC]"
            />
          </label>

          <label className="block text-xs">
            <span className="mb-1.5 block font-semibold text-[#183247]">
              {t.confirmPatientIdLabel}
            </span>
            <input
              type="text"
              dir="ltr"
              disabled={identityLock.locked}
              value={confirmIdInput}
              onChange={(e) => setConfirmIdInput(e.target.value)}
              className="w-full rounded-lg border border-[#1677C8]/25 bg-white px-3 py-2 font-mono tabular-nums text-sm text-[#183247] disabled:bg-[#EFF7FC]"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4">
          {identityLock.locked ? (
            <div className="flex flex-wrap items-center gap-3">
              <span
                className={`text-xs font-semibold ${
                  nameMatches && idMatches ? 'text-[#239B75]' : 'text-[#D9534F]'
                }`}
              >
                {nameMatches && idMatches ? t.identityLockedBanner : t.identityMismatchBanner}
              </span>
              <button
                type="button"
                onClick={onUnlockIdentity}
                className="rounded-lg border border-[#183247]/20 bg-white px-3 py-1.5 text-xs font-medium text-[#183247] hover:bg-[#EFF7FC] cursor-pointer"
              >
                {t.unlockIdentityBtn}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onLockIdentity(confirmNameInput, confirmIdInput)}
              className="inline-flex items-center gap-2 rounded-lg border border-[#1677C8] bg-white px-4 py-2 text-xs font-semibold text-[#1677C8] hover:bg-[#EFF7FC] cursor-pointer"
            >
              <Lock className="h-4 w-4" />
              <span>{t.lockIdentityBtn}</span>
            </button>
          )}

          <button
            type="button"
            disabled={!canSignNow || signing}
            onClick={onSignEncounter}
            className="inline-flex items-center gap-2 rounded-lg bg-[#239B75] px-5 py-2.5 text-xs font-bold text-white transition-colors hover:bg-[#1D8262] disabled:cursor-not-allowed disabled:bg-[#183247]/25 whitespace-nowrap cursor-pointer"
          >
            {signing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <FileCheck2 className="h-4 w-4" />
            )}
            <span>{signing ? t.signingEncounterBtn : t.signEncounterBtn}</span>
          </button>
        </div>

        {blockers.length > 0 && (
          <div className="rounded-xl border border-[#D9534F]/30 bg-[#D9534F]/5 p-4 text-xs text-[#183247]">
            <p className="font-bold text-[#D9534F]">
              {lang === 'ar'
                ? 'شروط مطلوبة لفتح بوابة التوقيع:'
                : 'Requirements blocking clinical sign-off:'}
            </p>
            <ul className="mt-1.5 list-disc space-y-1 ps-4">
              {blockers.map((b, i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
