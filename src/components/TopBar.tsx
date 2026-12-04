import { FilePlus2, Globe, ShieldCheck } from 'lucide-react';
import { getUiCopy } from '../i18n/translations.ts';
import type { ClinicianRole, UiLanguage } from '../types/clinical.ts';

export type ActiveTab = 'intake' | 'audit' | 'pack';

interface TopBarProps {
  lang: UiLanguage;
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onNewBlankEncounter: () => void;
  onToggleLanguage: () => void;
  role: ClinicianRole;
  onChangeRole: (role: ClinicianRole) => void;
  onOpenPrivacyModal: () => void;
  encounterId: string;
  documentVersion: number;
  isSigned: boolean;
}

export function TopBar({
  lang,
  activeTab,
  onSelectTab,
  onNewBlankEncounter,
  onToggleLanguage,
  role,
  onChangeRole,
  onOpenPrivacyModal,
  encounterId,
  documentVersion,
  isSigned,
}: TopBarProps) {
  const t = getUiCopy(lang);

  return (
    <div className="no-print sticky top-0 z-30 border-b border-[#0F2744]/10 bg-white/95 backdrop-blur-md">
      {/* Strict 3-Zone Top Bar */}
      <header className="mx-auto flex max-w-[1400px] items-center justify-between gap-8 px-6 py-3">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => onSelectTab('intake')}
          className="text-[16px] font-bold tracking-tight text-[#0F2744] transition-colors duration-150 hover:text-[#0D9488] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#0D9488]"
        >
          {t.brandName}
        </button>

        {/* Zone 2: Concise single-line navigation links */}
        <nav
          aria-label="Clinical Workflow Tabs"
          className="flex items-center gap-6 overflow-x-auto text-[13px] font-medium"
        >
          <button
            type="button"
            onClick={() => onSelectTab('intake')}
            className={`py-2 border-b-2 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'intake'
                ? 'border-[#0D9488] text-[#0F2744] font-semibold'
                : 'border-transparent text-[#52657D] hover:text-[#0F2744] hover:border-[#0F2744]/20'
            }`}
          >
            {t.navTab1}
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('audit')}
            className={`py-2 border-b-2 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'audit'
                ? 'border-[#0D9488] text-[#0F2744] font-semibold'
                : 'border-transparent text-[#52657D] hover:text-[#0F2744] hover:border-[#0F2744]/20'
            }`}
          >
            {t.navTab2}
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('pack')}
            className={`py-2 border-b-2 transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'pack'
                ? 'border-[#0D9488] text-[#0F2744] font-semibold'
                : 'border-transparent text-[#52657D] hover:text-[#0F2744] hover:border-[#0F2744]/20'
            }`}
          >
            {t.navTab3}
          </button>
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={onNewBlankEncounter}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0F2744] px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-all duration-150 hover:bg-[#193B66] active:scale-[0.99] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0D9488]"
          >
            <FilePlus2 className="h-3.5 w-3.5 text-[#5EEAD4]" />
            <span>{t.newBlankEncounter}</span>
          </button>
        </div>
      </header>

      {/* Workspace Governance & Context Toolbar */}
      <div className="border-t border-[#0F2744]/8 bg-[#F8FAFC]">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-4 px-6 py-1.5 text-xs text-[#52657D]">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onOpenPrivacyModal}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#0F2744]/12 bg-white px-2.5 py-1 text-[11px] font-medium text-[#0F2744] transition-all duration-150 hover:border-[#0D9488]/40 hover:bg-[#F0FDFA]/60 cursor-pointer"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-[#059669]" />
              <span>{t.pdplBadge}</span>
            </button>

            <span aria-hidden="true" className="h-3.5 w-px bg-[#CBD5E1]" />

            <span className="font-mono tabular-nums text-[11px] font-medium text-[#475569]" dir="ltr">
              {encounterId} · v{documentVersion} ·{' '}
              <span className={isSigned ? 'text-[#059669] font-semibold' : 'text-[#0F2744] font-semibold'}>
                {isSigned
                  ? lang === 'ar'
                    ? 'موقع ومعتمد'
                    : 'Signed'
                  : lang === 'ar'
                    ? 'مسودة عمل'
                    : 'Draft'}
              </span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="flex items-center gap-1.5">
              <span className="text-[11px] text-[#52657D] font-medium whitespace-nowrap">
                {t.roleLabel}:
              </span>
              <select
                value={role}
                onChange={(e) => onChangeRole(e.target.value as ClinicianRole)}
                className="clinical-input rounded-md px-2 py-1 text-[11px] font-semibold cursor-pointer"
              >
                <option value="attending">{t.roles.attending}</option>
                <option value="resident">{t.roles.resident}</option>
                <option value="privacy_officer">{t.roles.privacy_officer}</option>
              </select>
            </label>

            <span aria-hidden="true" className="h-3.5 w-px bg-[#CBD5E1]" />

            <button
              type="button"
              onClick={onOpenPrivacyModal}
              className="rounded-md border border-[#0F2744]/12 bg-white px-2.5 py-1 text-[11px] font-medium text-[#0F2744] transition-all duration-150 hover:border-[#0D9488]/40 hover:text-[#0F766E] whitespace-nowrap cursor-pointer"
            >
              {t.privacyControlsBtn}
            </button>

            <button
              type="button"
              onClick={onToggleLanguage}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#0D9488]/30 bg-[#F0FDFA] px-2.5 py-1 text-[11px] font-semibold text-[#0F766E] transition-all duration-150 hover:bg-[#CCFBF1]/70 whitespace-nowrap cursor-pointer"
            >
              <Globe className="h-3.5 w-3.5" />
              <span>{t.langSwitchLabel}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
