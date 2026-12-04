import type { EncounterState, PatientInstructionPack } from '../types/clinical.ts';

export const DEFAULT_GOOGLE_FORM_PREFILL_URL =
  'https://docs.google.com/forms/d/e/1FAIpQLSdUrIsNzUl9sIqYanfsSW8ItaXLAPPWl39CKA9E55-g66DPiA/viewform?usp=pp_url&entry.1068012189=s&entry.565655953=s&entry.1391140910=s&entry.1113270746=s&entry.1499472130=s&entry.757411128=s';

export const DEFAULT_GOOGLE_FORM_EMAIL_ENTRY_KEY = 'entry.1391140910';

export const GOOGLE_FORM_STORAGE_KEY = 'sanad_custom_google_form_prefill_url';
export const GOOGLE_FORM_EMAIL_ENTRY_KEY = 'sanad_google_form_email_entry_key';

// Keeping GET pre-fill URLs <= 3,800 encoded chars prevents HTTP 400 Bad Request from Google Front End.
export const MAX_SAFE_GOOGLE_FORM_URL_LENGTH = 3800;

export interface GoogleFormTemplate {
  baseUrl: string;
  entryKeys: string[];
  isCustom: boolean;
  rawTemplateUrl: string;
}

export interface GoogleFormMappedField {
  key: string;
  labelAr: string;
  labelEn: string;
  value: string;
  isEmailOnly?: boolean;
}

export function isValidEmailAddress(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true; // Optional when blank
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

function encodedLength(str: string): number {
  return encodeURIComponent(str).length;
}

export function clipSingleLineToEncodedBudget(raw: string, maxEncodedChars: number): string {
  const single = raw.replace(/\s+/g, ' ').trim();
  return clipToEncodedBudget(single, maxEncodedChars);
}

export function clipToEncodedBudget(raw: string, maxEncodedChars: number): string {
  const clean = raw
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .trim();

  if (!clean || maxEncodedChars <= 0) return '';
  if (encodedLength(clean) <= maxEncodedChars) return clean;

  let lo = 0;
  let hi = clean.length;
  const suffix = '…';
  const suffixLen = encodedLength(suffix);
  const target = Math.max(0, maxEncodedChars - suffixLen);

  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const slice = clean.slice(0, mid);
    if (encodedLength(slice) <= target) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  let cut = clean.slice(0, lo).trimEnd();
  if (cut.length > 0) {
    const lastCode = cut.charCodeAt(cut.length - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      cut = cut.slice(0, -1);
    }
  }
  return cut ? `${cut}${suffix}` : '';
}

export function parseGoogleFormTemplateUrl(
  rawUrl: string,
  isCustom = true
): GoogleFormTemplate {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      'Please enter a valid Google Form pre-fill URL starting with https://docs.google.com/forms/.'
    );
  }

  if (
    parsed.protocol !== 'https:' ||
    !parsed.hostname.endsWith('docs.google.com') ||
    !parsed.pathname.includes('/forms/')
  ) {
    throw new Error('URL must be a Google Forms link (https://docs.google.com/forms/...).');
  }

  const normalizedPath = parsed.pathname.replace(/\/(viewform|formResponse)$/i, '/viewform');
  const baseUrl = `${parsed.origin}${normalizedPath}`;

  const seen = new Set<string>();
  const entryKeys: string[] = [];
  for (const [key] of parsed.searchParams.entries()) {
    if (/^(entry\.\d+|emailAddress)$/i.test(key) && !seen.has(key)) {
      seen.add(key);
      entryKeys.push(key);
    }
  }

  if (entryKeys.length === 0) {
    throw new Error(
      'No pre-fill parameters (entry.<id>) found. In Google Forms, use "Get pre-filled link" and paste the full generated URL.'
    );
  }

  return {
    baseUrl,
    entryKeys,
    isCustom,
    rawTemplateUrl: trimmed,
  };
}

export const DEFAULT_GOOGLE_FORM_TEMPLATE: GoogleFormTemplate = parseGoogleFormTemplateUrl(
  DEFAULT_GOOGLE_FORM_PREFILL_URL,
  false
);

export function loadActiveGoogleFormTemplate(): GoogleFormTemplate {
  try {
    const saved = window.localStorage.getItem(GOOGLE_FORM_STORAGE_KEY);
    if (saved) return parseGoogleFormTemplateUrl(saved, true);
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_GOOGLE_FORM_TEMPLATE;
}

export function loadSavedEmailEntryKey(): string {
  try {
    return window.localStorage.getItem(GOOGLE_FORM_EMAIL_ENTRY_KEY) || '';
  } catch {
    return '';
  }
}

export function buildMappedGoogleFormFields(
  template: GoogleFormTemplate,
  encounter: EncounterState,
  pack: PatientInstructionPack,
  emailEntryKeyOverride?: string
): GoogleFormMappedField[] {
  const { intake, structured, signature } = encounter;
  const specialty =
    structured?.specialty.clinicianOverrideSpecialty ||
    structured?.specialty.primarySpecialtyEn ||
    'General Medicine';
  const patientEmail = (intake.patientEmail || '').trim();
  const explicitEmailKey = (emailEntryKeyOverride || '').trim();

  const keys = [...template.entryKeys];
  let resolvedEmailKey =
    explicitEmailKey && /^(entry\.\d+|emailAddress)$/i.test(explicitEmailKey)
      ? explicitEmailKey
      : keys.includes(DEFAULT_GOOGLE_FORM_EMAIL_ENTRY_KEY)
        ? DEFAULT_GOOGLE_FORM_EMAIL_ENTRY_KEY
        : keys.includes('emailAddress')
          ? 'emailAddress'
          : '';

  if (resolvedEmailKey && !keys.includes(resolvedEmailKey)) {
    keys.push(resolvedEmailKey);
  } else if (!resolvedEmailKey && patientEmail && keys.length === 5 && !keys.includes('emailAddress')) {
    // Dedicated email-only entry in pre-fill links when a custom 5-field form has no email entry specified yet
    resolvedEmailKey = 'emailAddress';
    keys.push('emailAddress');
  }

  const clinicalKeys = keys.filter((k) => k !== resolvedEmailKey);

  const overheadLen =
    template.baseUrl.length +
    '?usp=pp_url'.length +
    keys.reduce((acc, k) => acc + k.length + 2, 0);
  const totalValueBudget = Math.max(1200, MAX_SAFE_GOOGLE_FORM_URL_LENGTH - overheadLen - 80);
  const perFieldBudget = Math.floor(
    (totalValueBudget - encodedLength(patientEmail)) / Math.max(1, clinicalKeys.length)
  );

  // Field 1: Strictly Patient Identity, Encounter ID & Signature (email has its own dedicated field)
  const section1Raw = [
    `Patient: ${intake.patientName || '—'}`,
    `ID: ${intake.patientId || '—'}`,
    `Encounter: ${pack.encounterId} v${pack.documentVersion}`,
    `Specialty: ${specialty}`,
    signature?.signed
      ? `Signed: ${signature.clinicianName} (${signature.clinicianRole}) | Hash: ${signature.integrityHash}`
      : 'Status: Draft',
  ].join(' | ');

  const icdSummary = (structured?.icd10Suggestions || [])
    .slice(0, 4)
    .map((c) => `${c.code} (${c.description})`)
    .join('; ');

  const section2Raw = [
    `AR: ${pack.arabic.conditionSummary}`,
    `EN: ${pack.english.conditionSummary}`,
    icdSummary ? `ICD-10: ${icdSummary}` : '',
  ]
    .filter(Boolean)
    .join(' | ');

  const medsAr = pack.arabic.medicationInstructions
    .slice(0, 4)
    .map((m) => `${m.medicationName}: ${m.howToTake}`)
    .join('; ');
  const medsEn = pack.english.medicationInstructions
    .slice(0, 4)
    .map((m) => `${m.medicationName}: ${m.howToTake}`)
    .join('; ');

  const section3Raw = [
    medsAr ? `AR Meds: ${medsAr}` : '',
    pack.arabic.treatmentInstructions.length > 0
      ? `AR Plan: ${pack.arabic.treatmentInstructions.slice(0, 2).join('؛ ')}`
      : '',
    medsEn ? `EN Meds: ${medsEn}` : '',
    pack.english.treatmentInstructions.length > 0
      ? `EN Plan: ${pack.english.treatmentInstructions.slice(0, 2).join('; ')}`
      : '',
  ]
    .filter(Boolean)
    .join(' | ');

  const section4Raw = [
    pack.arabic.warningSigns.length > 0
      ? `AR Warnings: ${pack.arabic.warningSigns.slice(0, 2).join('؛ ')}`
      : '',
    `AR Emergency: ${pack.arabic.emergencyCareInstructions}`,
    pack.english.warningSigns.length > 0
      ? `EN Warnings: ${pack.english.warningSigns.slice(0, 2).join('; ')}`
      : '',
    `EN Emergency: ${pack.english.emergencyCareInstructions}`,
    pack.english.lifestyleModifications.length > 0
      ? `Lifestyle: ${pack.english.lifestyleModifications.slice(0, 2).join('; ')}`
      : '',
  ].join('\n');

  const section5Raw = [
    `AR Follow-Up: ${pack.arabic.followUpSchedule}`,
    `EN Follow-Up: ${pack.english.followUpSchedule}`,
    `Contact: ${pack.english.contactAndReferral}`,
    signature?.timestamp ? `Signed At: ${signature.timestamp}` : '',
  ].join('\n');

  const canonicalSections = [
    {
      labelAr: '١. هوية المريض ورقم الزيارة وتوقيع الطبيب',
      labelEn: '1. Patient Identity, Encounter ID & Clinician Signature',
      raw: section1Raw,
      singleLine: true,
    },
    {
      labelAr: '٢. ملخص الحالة والتشخيصات',
      labelEn: '2. Condition Explanation & ICD-10 Diagnoses',
      raw: section2Raw,
      singleLine: true,
    },
    {
      labelAr: '٣. تعليمات الأدوية والعلاج',
      labelEn: '3. Medications & Treatment Instructions',
      raw: section3Raw,
      singleLine: true,
    },
    {
      labelAr: '٤. علامات الخطر والطوارئ ونمط الحياة',
      labelEn: '4. Warning Signs, Emergency Care, Lifestyle & Diet',
      raw: section4Raw,
      singleLine: false,
    },
    {
      labelAr: '٥. المتابعة والتواصل وتوقيت التوقيع',
      labelEn: '5. Follow-Up Schedule, Contact & Signed Timestamp',
      raw: section5Raw,
      singleLine: false,
    },
  ];

  const totalClinical = clinicalKeys.length;

  return keys.map((key) => {
    if (resolvedEmailKey && key === resolvedEmailKey) {
      return {
        key,
        labelAr: `البريد الإلكتروني للمريض — بريد فقط (${key})`,
        labelEn: `Patient Email — Email Only (${key})`,
        value: patientEmail,
        isEmailOnly: true,
      };
    }

    const clinicalIdx = clinicalKeys.indexOf(key);

    if (totalClinical === 1) {
      return {
        key,
        labelAr: `حقل النموذج الكامل (${key})`,
        labelEn: `Full Patient Pack (${key})`,
        value: clipToEncodedBudget(
          canonicalSections.map((s) => s.raw).filter(Boolean).join('\n'),
          totalValueBudget
        ),
      };
    }

    if (clinicalIdx >= 0 && clinicalIdx < canonicalSections.length) {
      if (clinicalIdx === totalClinical - 1 && totalClinical < 5) {
        const remaining = canonicalSections.slice(clinicalIdx);
        return {
          key,
          labelAr: `${remaining.map((s) => s.labelAr).join(' + ')} (${key})`,
          labelEn: `${remaining.map((s) => s.labelEn).join(' + ')} (${key})`,
          value: clipToEncodedBudget(
            remaining.map((s) => s.raw).join('\n'),
            perFieldBudget * remaining.length
          ),
        };
      }
      const sec = canonicalSections[clinicalIdx];
      return {
        key,
        labelAr: `${sec.labelAr} (${key})`,
        labelEn: `${sec.labelEn} (${key})`,
        value: sec.singleLine
          ? clipSingleLineToEncodedBudget(sec.raw, perFieldBudget)
          : clipToEncodedBudget(sec.raw, perFieldBudget),
      };
    }

    return {
      key,
      labelAr: `حقل إضافي (${key})`,
      labelEn: `Additional Field (${key})`,
      value: '',
    };
  });
}

export function buildGoogleFormPrefillUrl(
  baseUrl: string,
  fields: GoogleFormMappedField[]
): string {
  const buildUrl = (items: GoogleFormMappedField[]) => {
    const params = new URLSearchParams();
    params.set('usp', 'pp_url');
    for (const field of items) {
      params.set(field.key, field.value || '');
    }
    return `${baseUrl}?${params.toString()}`;
  };

  let candidateUrl = buildUrl(fields);
  if (candidateUrl.length <= MAX_SAFE_GOOGLE_FORM_URL_LENGTH) {
    return candidateUrl;
  }

  const overhead =
    baseUrl.length +
    '?usp=pp_url'.length +
    fields.reduce((acc, f) => acc + f.key.length + 2, 0);
  const available = Math.max(600, MAX_SAFE_GOOGLE_FORM_URL_LENGTH - overhead - 40);
  const maxPerField = Math.max(120, Math.floor(available / Math.max(1, fields.length)));

  const trimmedFields = fields.map((f) => ({
    ...f,
    value: f.isEmailOnly ? f.value.trim() : clipToEncodedBudget(f.value, maxPerField),
  }));
  candidateUrl = buildUrl(trimmedFields);
  return candidateUrl;
}
