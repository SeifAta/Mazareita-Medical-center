import { RefreshCw, ShieldAlert, Trash2, X } from 'lucide-react';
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
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-[#183247]/40 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="privacy-modal-title"
    >
      <div className="clinical-surface max-h-[88vh] w-full max-w-3xl overflow-y-auto rounded-2xl p-6">
        <div className="flex items-start justify-between gap-4 border-b border-[#1677C8]/15 pb-4">
          <div>
            <h2 id="privacy-modal-title" className="text-lg font-bold text-[#183247]">
              {t.privacyModalTitle}
            </h2>
            <p className="mt-1 text-xs text-[#183247]/70">{t.pdplBadge}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#183247]/60 hover:bg-[#EFF7FC] hover:text-[#183247] cursor-pointer"
            aria-label={t.closeBtn}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-5">
          {/* Consent & PII Minimization Controls */}
          <div className="grid gap-4 md:grid-cols-2">
            <label className="flex items-start gap-3 rounded-xl border border-[#1677C8]/15 bg-[#EFF7FC]/60 p-3.5 text-xs">
              <input
                type="checkbox"
                checked={privacy.pdplConsentConfirmed}
                onChange={(e) =>
                  onUpdatePrivacy({ ...privacy, pdplConsentConfirmed: e.target.checked })
                }
                className="mt-0.5 h-4 w-4 accent-[#1677C8]"
              />
              <span className="leading-relaxed text-[#183247]">{t.consentLabel}</span>
            </label>

            <label className="flex items-start gap-3 rounded-xl border border-[#1677C8]/15 bg-[#EFF7FC]/60 p-3.5 text-xs">
              <input
                type="checkbox"
                checked={privacy.minimizePiiToExternalAi}
                onChange={(e) =>
                  onUpdatePrivacy({ ...privacy, minimizePiiToExternalAi: e.target.checked })
                }
                className="mt-0.5 h-4 w-4 accent-[#1677C8]"
              />
              <span className="leading-relaxed text-[#183247]">{t.minimizePiiLabel}</span>
            </label>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-[#1677C8]/15 bg-white p-4">
            <div className="flex flex-wrap items-center gap-4">
              <label className="text-xs font-medium text-[#183247]">
                <span className="block mb-1 text-[#183247]/70">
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
                  className="rounded-lg border border-[#1677C8]/25 bg-white px-3 py-1.5 text-xs text-[#183247]"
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

              <label className="text-xs font-medium text-[#183247]">
                <span className="block mb-1 text-[#183247]/70">{t.retentionLabel}</span>
                <select
                  value={privacy.retentionMinutes}
                  disabled={busyAction}
                  onChange={(e) => void handleRetentionSave(Number(e.target.value))}
                  className="rounded-lg border border-[#1677C8]/25 bg-white px-3 py-1.5 text-xs font-mono tabular-nums text-[#183247]"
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#D9534F]/35 bg-[#D9534F]/10 px-3.5 py-2 text-xs font-semibold text-[#D9534F] hover:bg-[#D9534F]/15 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{t.purgeSessionBtn}</span>
            </button>
          </div>

          {statusMsg && (
            <div className="flex items-center gap-2 rounded-lg border border-[#E5A23B]/40 bg-[#E5A23B]/10 px-3 py-2 text-xs text-[#183247]">
              <ShieldAlert className="h-4 w-4 text-[#E5A23B]" />
              <span>{statusMsg}</span>
            </div>
          )}

          {/* Server Audit Log Table */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#183247]">{t.auditLogTitle}</h3>
              <button
                type="button"
                onClick={() => void loadLogs()}
                disabled={loadingLogs}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#1677C8] hover:underline cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingLogs ? 'animate-spin' : ''}`} />
                <span>{lang === 'ar' ? 'تحديث' : 'Refresh'}</span>
              </button>
            </div>

            <div className="max-h-60 overflow-auto rounded-xl border border-[#1677C8]/15 bg-white">
              {logs.length === 0 ? (
                <p className="p-4 text-center text-xs text-[#183247]/60">
                  {lang === 'ar'
                    ? 'لا توجد أحداث مسجلة بعد في هذه الجلسة.'
                    : 'No audit events recorded yet in this session.'}
                </p>
              ) : (
                <table className="w-full text-start text-xs">
                  <thead className="border-b border-[#1677C8]/12 bg-[#EFF7FC] text-[#183247]/70">
                    <tr>
                      <th className="px-3 py-2 font-medium">{lang === 'ar' ? 'الوقت' : 'Time'}</th>
                      <th className="px-3 py-2 font-medium">{lang === 'ar' ? 'الدور' : 'Role'}</th>
                      <th className="px-3 py-2 font-medium">{lang === 'ar' ? 'الإجراء' : 'Action'}</th>
                      <th className="px-3 py-2 font-medium">{lang === 'ar' ? 'التفاصيل' : 'Detail'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1677C8]/10">
                    {logs.map((entry) => (
                      <tr key={entry.id} className="hover:bg-[#EFF7FC]/50">
                        <td className="px-3 py-2 font-mono tabular-nums text-[11px] text-[#183247]/70 whitespace-nowrap" dir="ltr">
                          {new Date(entry.timestamp).toLocaleTimeString()}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">{entry.actorRole}</td>
                        <td className="px-3 py-2 font-mono text-[11px] font-medium text-[#1677C8] whitespace-nowrap" dir="ltr">
                          {entry.action}
                        </td>
                        <td className="px-3 py-2 text-[#183247]/80" dir="auto">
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
