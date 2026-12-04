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
  preferredProvider: 'gemini' | 'openai';
  onChangeProvider: (provider: 'gemini' | 'openai') => void;
  openaiConfigured: boolean;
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
  preferredProvider,
  onChangeProvider,
  openaiConfigured,
  onOpenPrivacyModal,
  encounterId,
  documentVersion,
  isSigned,
}: TopBarProps) {
  const t = getUiCopy(lang);

  return (
    <div className="no-print sticky top-0 z-30 border-b border-[#1677C8]/15 bg-white/85 backdrop-blur-md">
      {/* Strict 3-Zone Top Bar */}
      <header className="mx-auto flex max-w-[1380px] items-center justify-between gap-8 px-6 py-3.5">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => onSelectTab('intake')}
          className="text-lg font-bold tracking-tight text-[#183247] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#1677C8]"
        >
          {t.brandName}
        </button>

        {/* Zone 2: Concise single-line navigation links */}
        <nav
          aria-label="Clinical Workflow Tabs"
          className="flex items-center gap-6 overflow-x-auto text-sm font-medium"
        >
          <button
            type="button"
            onClick={() => onSelectTab('intake')}
            className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'intake'
                ? 'border-[#1677C8] text-[#1677C8] font-semibold'
                : 'border-transparent text-[#183247]/70 hover:text-[#183247]'
            }`}
          >
            {t.navTab1}
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('audit')}
            className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'audit'
                ? 'border-[#1677C8] text-[#1677C8] font-semibold'
                : 'border-transparent text-[#183247]/70 hover:text-[#183247]'
            }`}
          >
            {t.navTab2}
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('pack')}
            className={`py-1.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'pack'
                ? 'border-[#1677C8] text-[#1677C8] font-semibold'
                : 'border-transparent text-[#183247]/70 hover:text-[#183247]'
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
            className="inline-flex items-center gap-2 rounded-lg bg-[#1677C8] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1262A7] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FilePlus2 className="h-4 w-4" />
            <span>{t.newBlankEncounter}</span>
          </button>
        </div>
      </header>

      {/* Workspace Governance & Context Toolbar */}
      <div className="border-t border-[#1677C8]/10 bg-[#EFF7FC]/75">
        <div className="mx-auto flex max-w-[1380px] flex-wrap items-center justify-between gap-4 px-6 py-2 text-xs text-[#183247]/80">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onOpenPrivacyModal}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#1677C8]/20 bg-white/80 px-2.5 py-1 font-medium text-[#183247] transition-colors hover:border-[#1677C8]/45 cursor-pointer"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-[#239B75]" />
              <span>{t.pdplBadge}</span>
            </button>

            <span aria-hidden="true" className="text-[#183247]/30">
              ·
            </span>

            <span className="font-mono tabular-nums text-[11px] text-[#183247]/70" dir="ltr">
              {encounterId} · v{documentVersion} ·{' '}
              {isSigned
                ? lang === 'ar'
                  ? 'موقع ومعتمد'
                  : 'Signed'
                : lang === 'ar'
                  ? 'مسودة عمل'
                  : 'Draft'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5">
              <span className="text-[#183247]/65 whitespace-nowrap">{t.roleLabel}:</span>
              <select
                value={role}
                onChange={(e) => onChangeRole(e.target.value as ClinicianRole)}
                className="rounded-md border border-[#1677C8]/20 bg-white px-2 py-1 text-xs font-medium text-[#183247] focus:border-[#1677C8] focus:outline-none"
              >
                <option value="attending">{t.roles.attending}</option>
                <option value="resident">{t.roles.resident}</option>
                <option value="privacy_officer">{t.roles.privacy_officer}</option>
              </select>
            </label>

            {openaiConfigured && (
              <label className="flex items-center gap-1.5">
                <span className="text-[#183247]/65 whitespace-nowrap">{t.aiProviderLabel}:</span>
                <select
                  value={preferredProvider}
                  onChange={(e) =>
                    onChangeProvider(e.target.value === 'openai' ? 'openai' : 'gemini')
                  }
                  className="rounded-md border border-[#1677C8]/20 bg-white px-2 py-1 text-xs font-medium text-[#183247] focus:border-[#1677C8] focus:outline-none"
                >
                  <option value="gemini">Gemini (Default)</option>
                  <option value="openai">OpenAI Compatible</option>
                </select>
              </label>
            )}

            <button
              type="button"
              onClick={onOpenPrivacyModal}
              className="rounded-md border border-[#1677C8]/20 bg-white px-2.5 py-1 font-medium text-[#1677C8] transition-colors hover:bg-[#1677C8]/5 whitespace-nowrap cursor-pointer"
            >
              {t.privacyControlsBtn}
            </button>

            <button
              type="button"
              onClick={onToggleLanguage}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#1677C8]/25 bg-white px-2.5 py-1 font-semibold text-[#1677C8] transition-colors hover:bg-[#1677C8]/5 whitespace-nowrap cursor-pointer"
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
