import { RefreshCw, ShieldAlert, ShieldCheck, Trash2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getUiCopy } from '../i18n/translations.ts';
import {
  fetchAuditLogsApi,
  purgeSessionApi,
  updateRetentionApi,
} from '../services/apiClient.ts';
import type {
  AuditLogEntry,
  ClinicianRole,
  PrivacyPolicyState,
  UiLanguage,
} from '../types/clinical.ts';

interface PrivacyModalProps {
  open: boolean;
  onClose: () => void;
  lang: UiLanguage;
  role: ClinicianRole;
  clinicianName: string;
  privacy: PrivacyPolicyState;
  onUpdatePrivacy: (next: PrivacyPolicyState) => void;
  onSessionPurged: () => void;
}

export function PrivacyModal({
  open,
  onClose,
  lang,
  role,
  clinicianName,
  privacy,
  onUpdatePrivacy,
  onSessionPurged,
}: PrivacyModalProps) {
  const t = getUiCopy(lang);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');

  const loadLogs = async () => {
    setLoadingLogs(true);
    try {
      const res = await fetchAuditLogsApi(role, clinicianName);
      setLogs(res.logs);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Unable to load audit logs.');
    } finally {
      setLoadingLogs(false);
    }
  };

  useEffect(() => {
    if (open) {
      void loadLogs();
    }
  }, [open]);

  if (!open) return null;

  const handleRetentionSave = async (minutes: number) => {
    setBusyAction(true);
    setStatusMsg('');
    try {
      const res = await updateRetentionApi({
        retentionMinutes: minutes,
        role,
        clinicianName,
      });
      onUpdatePrivacy({ ...privacy, retentionMinutes: res.retentionMinutes });
      await loadLogs();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to update retention.');
    } finally {
      setBusyAction(false);
    }
  };

  const handlePurge = async () => {
    setBusyAction(true);
    setStatusMsg('');
    try {
      await purgeSessionApi(role, clinicianName);
      onSessionPurged();
      onClose();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to purge session.');
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#0F2744]/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="privacy-modal-title"
    >
      <div className="clinical-surface flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl">
        {/* Deep Navy Modal Header Strip */}
        <div className="flex items-center justify-between gap-4 bg-[#0F2744] px-6 py-4 text-white shrink-0">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10 ring-1 ring-white/15">
              <ShieldCheck className="h-4.5 w-4.5 text-[#5EEAD4]" />
            </div>
            <div>
              <h2 id="privacy-modal-title" className="text-base font-bold tracking-tight text-white">
                {t.privacyModalTitle}
              </h2>
              <p className="mt-0.5 text-xs text-white/75">{t.pdplBadge}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-white/70 transition-colors hover:bg-white/10 hover:text-white cursor-pointer"
            aria-label={t.closeBtn}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="space-y-5 overflow-y-auto p-6">
          {/* Consent & PII Minimization Controls */}
          <div className="grid gap-3.5 md:grid-cols-2">
            <label className="flex items-start gap-3 rounded-xl border border-[#0F2744]/10 bg-[#F8FAFC] p-3.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={privacy.pdplConsentConfirmed}
                onChange={(e) =>
                  onUpdatePrivacy({ ...privacy, pdplConsentConfirmed: e.target.checked })
                }
                className="mt-0.5 h-4 w-4 accent-[#0D9488]"
              />
              <span className="leading-relaxed text-[#0F2744]">{t.consentLabel}</span>
            </label>

            <label className="flex items-start gap-3 rounded-xl border border-[#0F2744]/10 bg-[#F8FAFC] p-3.5 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={privacy.minimizePiiToExternalAi}
                onChange={(e) =>
                  onUpdatePrivacy({ ...privacy, minimizePiiToExternalAi: e.target.checked })
                }
                className="mt-0.5 h-4 w-4 accent-[#0D9488]"
              />
              <span className="leading-relaxed text-[#0F2744]">{t.minimizePiiLabel}</span>
            </label>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-[#0F2744]/10 bg-white p-4">
            <div className="flex flex-wrap items-center gap-4">
              <label className="text-xs font-medium text-[#0F2744]">
                <span className="mb-1 block font-semibold text-[#475569]">
                  {lang === 'ar' ? 'الأساس القانوني للمعالجة' : 'Legal Basis'}
                </span>
                <select
                  value={privacy.legalBasis}
                  onChange={(e) =>
                    onUpdatePrivacy({
                      ...privacy,
                      legalBasis: e.target.value as PrivacyPolicyState['legalBasis'],
                    })
                  }
                  className="clinical-input rounded-lg px-3 py-1.5 text-xs"
                >
                  <option value="treatment_care">
                    {lang === 'ar' ? 'تقديم الرعاية الصحية والتشخيص' : 'Medical Care & Treatment'}
                  </option>
                  <option value="explicit_consent">
                    {lang === 'ar' ? 'موافقة صريحة موثقة' : 'Explicit Patient Consent'}
                  </option>
                  <option value="emergency_vital_interest">
                    {lang === 'ar' ? 'ضرورة حيوية / طوارئ' : 'Vital Interest / Emergency'}
                  </option>
                </select>
              </label>

              <label className="text-xs font-medium text-[#0F2744]">
                <span className="mb-1 block font-semibold text-[#475569]">{t.retentionLabel}</span>
                <select
                  value={privacy.retentionMinutes}
                  disabled={busyAction}
                  onChange={(e) => void handleRetentionSave(Number(e.target.value))}
                  className="clinical-input rounded-lg px-3 py-1.5 font-mono tabular-nums text-xs"
                >
                  <option value={30}>30</option>
                  <option value={60}>60</option>
                  <option value={120}>120</option>
                  <option value={480}>480</option>
                </select>
              </label>
            </div>

            <button
              type="button"
              disabled={busyAction}
              onClick={() => void handlePurge()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2 text-xs font-semibold text-[#DC2626] transition-colors hover:bg-[#FEE2E2] cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{t.purgeSessionBtn}</span>
            </button>
          </div>

          {statusMsg && (
            <div className="flex items-center gap-2 rounded-lg border border-[#F59E0B]/35 bg-[#FFFBEB] px-3 py-2 text-xs font-medium text-[#92400E]">
              <ShieldAlert className="h-4 w-4 text-[#D97706]" />
              <span>{statusMsg}</span>
            </div>
          )}

          {/* Server Audit Log Table */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#0F2744]">{t.auditLogTitle}</h3>
              <button
                type="button"
                onClick={() => void loadLogs()}
                disabled={loadingLogs}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0F766E] hover:underline cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingLogs ? 'animate-spin' : ''}`} />
                <span>{lang === 'ar' ? 'تحديث' : 'Refresh'}</span>
              </button>
            </div>

            <div className="max-h-60 overflow-auto rounded-xl border border-[#0F2744]/10 bg-white">
              {logs.length === 0 ? (
                <p className="p-4 text-center text-xs text-[#64748B]">
                  {lang === 'ar'
                    ? 'لا توجد أحداث مسجلة بعد في هذه الجلسة.'
                    : 'No audit events recorded yet in this session.'}
                </p>
              ) : (
                <table className="w-full text-start text-xs">
                  <thead className="border-b border-[#0F2744]/8 bg-[#F8FAFC] text-[#475569]">
                    <tr>
                      <th className="px-3 py-2 font-semibold">{lang === 'ar' ? 'الوقت' : 'Time'}</th>
                      <th className="px-3 py-2 font-semibold">{lang === 'ar' ? 'الدور' : 'Role'}</th>
                      <th className="px-3 py-2 font-semibold">{lang === 'ar' ? 'الإجراء' : 'Action'}</th>
                      <th className="px-3 py-2 font-semibold">{lang === 'ar' ? 'التفاصيل' : 'Detail'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#0F2744]/6">
                    {logs.map((entry) => (
                      <tr key={entry.id} className="transition-colors hover:bg-[#F8FAFC]">
                        <td
                          className="px-3 py-2 font-mono tabular-nums text-[11px] text-[#64748B] whitespace-nowrap"
                          dir="ltr"
                        >
                          {new Date(entry.timestamp).toLocaleTimeString()}
                        </td>
                        <td className="px-3 py-2 font-medium text-[#0F2744] whitespace-nowrap">
                          {entry.actorRole}
                        </td>
                        <td
                          className="px-3 py-2 font-mono text-[11px] font-semibold text-[#0F766E] whitespace-nowrap"
                          dir="ltr"
                        >
                          {entry.action}
                        </td>
                        <td className="px-3 py-2 text-[#334155]" dir="auto">
                          {entry.detail}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
