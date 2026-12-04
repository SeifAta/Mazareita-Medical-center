export interface InspectedGoogleFormField {
  entryKey: string;
  title: string;
  type: 'short_text' | 'paragraph' | 'other';
  required: boolean;
}

export interface InspectedGoogleFormSchema {
  formTitle: string;
  viewformUrl: string;
  formResponseUrl: string;
  fields: InspectedGoogleFormField[];
  detectedEmailEntryKey: string;
  collectsEmailAddress: boolean;
}

export interface GoogleFormSubmitResult {
  submitted: boolean;
  statusCode: number;
  formResponseUrl: string;
  submittedAt: string;
  fieldsSubmitted: number;
  usedEmailEntryKey?: string;
  emailFieldStatus: 'submitted_dedicated' | 'not_on_form' | 'not_provided';
  errorMessage?: string;
}

export function normalizeGoogleFormUrls(rawUrl: string): {
  viewformUrl: string;
  formResponseUrl: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid Google Form URL.');
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname !== 'docs.google.com' ||
    !parsed.pathname.includes('/forms/')
  ) {
    throw new Error('Only https://docs.google.com/forms/ URLs are permitted.');
  }

  const basePath = parsed.pathname.replace(/\/(viewform|formResponse)$/i, '');
  const originPath = `${parsed.origin}${basePath}`;
  return {
    viewformUrl: `${originPath}/viewform`,
    formResponseUrl: `${originPath}/formResponse`,
  };
}

export async function inspectGoogleFormSchema(
  rawUrl: string
): Promise<InspectedGoogleFormSchema> {
  const { viewformUrl, formResponseUrl } = normalizeGoogleFormUrls(rawUrl);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const resp = await fetch(viewformUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; MazareitaMedicalCenter/1.0)',
      },
      signal: controller.signal,
    });

    if (resp.status >= 300 && resp.status < 400) {
      throw new Error('Google Form requires Google Sign-In and cannot be inspected anonymously.');
    }

    if (!resp.ok) {
      throw new Error(`Unable to read Google Form schema (HTTP ${resp.status}).`);
    }

    const html = await resp.text();
    const match = html.match(/var\s+FB_PUBLIC_LOAD_DATA_\s*=\s*(\[[\s\S]*?\]);\s*<\/script>/);
    if (!match) {
      throw new Error('Google Form schema metadata was not found on the page.');
    }

    const payload = JSON.parse(match[1]) as unknown[];
    const formMeta = Array.isArray(payload[1]) ? (payload[1] as unknown[]) : [];
    const formTitle =
      typeof formMeta[8] === 'string'
        ? formMeta[8]
        : typeof payload[3] === 'string'
          ? payload[3]
          : 'Google Form';

    const rawQuestions = Array.isArray(formMeta[1]) ? (formMeta[1] as unknown[]) : [];
    const fields: InspectedGoogleFormField[] = [];

    for (const q of rawQuestions) {
      if (!Array.isArray(q)) continue;
      const title = typeof q[1] === 'string' ? q[1] : '';
      const qTypeNum = typeof q[3] === 'number' ? q[3] : -1;
      const inputs = Array.isArray(q[4]) ? (q[4] as unknown[]) : [];
      const firstInput = Array.isArray(inputs[0]) ? (inputs[0] as unknown[]) : null;
      const entryId = firstInput && typeof firstInput[0] === 'number' ? firstInput[0] : null;
      const required = Boolean(firstInput && firstInput[2] === 1);

      if (entryId) {
        fields.push({
          entryKey: `entry.${entryId}`,
          title: title || `entry.${entryId}`,
          type: qTypeNum === 0 ? 'short_text' : qTypeNum === 1 ? 'paragraph' : 'other',
          required,
        });
      }
    }

    const emailField = fields.find((f) =>
      /email|e-mail|بريد/i.test(f.title)
    );
    // If the form has >= 6 fields and the 6th field was added after the 5 canonical clinical sections, treat it as candidate email field if named email or positioned 6th
    const sixthField = !emailField && fields.length === 6 ? fields[5] : undefined;

    const formSettings = Array.isArray(formMeta[10]) ? (formMeta[10] as unknown[]) : [];
    const collectsEmailAddress = formSettings[4] === 1 || formSettings[4] === 2;

    return {
      formTitle,
      viewformUrl,
      formResponseUrl,
      fields,
      detectedEmailEntryKey: emailField?.entryKey || sixthField?.entryKey || '',
      collectsEmailAddress,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function submitGoogleFormResponse(params: {
  formUrl: string;
  fields: Array<{ key: string; value: string }>;
  patientEmail?: string;
  emailEntryKey?: string;
}): Promise<GoogleFormSubmitResult> {
  const { formUrl, fields, patientEmail = '', emailEntryKey = '' } = params;
  const { formResponseUrl } = normalizeGoogleFormUrls(formUrl);

  let schema: InspectedGoogleFormSchema | null = null;
  try {
    schema = await inspectGoogleFormSchema(formUrl);
  } catch {
    schema = null;
  }

  const schemaFieldMap = new Map<string, InspectedGoogleFormField>();
  if (schema) {
    for (const f of schema.fields) {
      schemaFieldMap.set(f.entryKey, f);
    }
  }

  const trimmedEmail = patientEmail.trim();
  const resolvedEmailKey =
    emailEntryKey.trim() ||
    schema?.detectedEmailEntryKey ||
    (schema?.collectsEmailAddress ? 'emailAddress' : '');

  const formBody = new URLSearchParams();
  let submittedCount = 0;

  // Map provided fields and sanitize short-text single-line constraints
  const submittedKeys = new Set<string>();
  for (let i = 0; i < fields.length; i++) {
    const item = fields[i];
    if (!item?.key || !/^(entry\.\d+|emailAddress)$/i.test(item.key)) continue;

    // Only submit built-in emailAddress if the form actually collects emails or explicitly targets it
    if (
      item.key.toLowerCase() === 'emailaddress' &&
      resolvedEmailKey.toLowerCase() !== 'emailaddress'
    ) {
      continue;
    }

    let val = String(item.value || '').trim();
    if (resolvedEmailKey && item.key === resolvedEmailKey) {
      val = trimmedEmail || val;
    }

    const meta = schemaFieldMap.get(item.key);
    if (meta?.type === 'short_text') {
      val = val.replace(/\s*\n+\s*/g, ' | ').trim();
    }
    if (!val && meta?.required) {
      val = resolvedEmailKey && item.key === resolvedEmailKey ? 'not-provided@example.com' : '—';
    }

    formBody.append(item.key, val);
    submittedKeys.add(item.key);
    submittedCount++;
  }

  // Ensure any required fields on the live form not present in `fields` are also populated
  if (schema) {
    for (const f of schema.fields) {
      if (submittedKeys.has(f.entryKey)) continue;
      if (resolvedEmailKey && f.entryKey === resolvedEmailKey) {
        formBody.append(
          f.entryKey,
          trimmedEmail || (f.required ? 'not-provided@example.com' : '')
        );
        submittedKeys.add(f.entryKey);
        submittedCount++;
      } else if (f.required) {
        formBody.append(f.entryKey, '—');
        submittedKeys.add(f.entryKey);
        submittedCount++;
      }
    }
  }

  if (resolvedEmailKey && !submittedKeys.has(resolvedEmailKey)) {
    if (trimmedEmail || schema?.collectsEmailAddress) {
      formBody.append(resolvedEmailKey, trimmedEmail || 'not-provided@example.com');
      submittedKeys.add(resolvedEmailKey);
      submittedCount++;
    }
  }

  const submittedDedicatedEmail = Boolean(
    trimmedEmail && resolvedEmailKey && submittedKeys.has(resolvedEmailKey)
  );
  const emailFieldStatus: GoogleFormSubmitResult['emailFieldStatus'] = !trimmedEmail
    ? 'not_provided'
    : submittedDedicatedEmail
      ? 'submitted_dedicated'
      : 'not_on_form';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const resp = await fetch(formResponseUrl, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'User-Agent': 'Mozilla/5.0 (compatible; MazareitaMedicalCenter/1.0)',
      },
      body: formBody.toString(),
      signal: controller.signal,
    });

    if (resp.status >= 300 && resp.status < 400) {
      return {
        submitted: false,
        statusCode: resp.status,
        formResponseUrl,
        submittedAt: new Date().toISOString(),
        fieldsSubmitted: submittedCount,
        usedEmailEntryKey: resolvedEmailKey || undefined,
        emailFieldStatus,
        errorMessage:
          'Google Form redirected to sign-in. Make sure the form allows responses from anyone with the link, or open the pre-filled link in your browser.',
      };
    }

    const respText = await resp.text().catch(() => '');
    if (resp.status === 200) {
      const hasErrorMarker = /freebirdFormviewerViewResponseInvalid/i.test(respText);
      if (hasErrorMarker) {
        return {
          submitted: false,
          statusCode: 400,
          formResponseUrl,
          submittedAt: new Date().toISOString(),
          fieldsSubmitted: submittedCount,
          usedEmailEntryKey: resolvedEmailKey || undefined,
          emailFieldStatus,
          errorMessage:
            'Google Form rejected one or more field values (check required fields or email format).',
        };
      }
      return {
        submitted: true,
        statusCode: 200,
        formResponseUrl,
        submittedAt: new Date().toISOString(),
        fieldsSubmitted: submittedCount,
        usedEmailEntryKey: resolvedEmailKey || undefined,
        emailFieldStatus,
      };
    }

    return {
      submitted: false,
      statusCode: resp.status,
      formResponseUrl,
      submittedAt: new Date().toISOString(),
      fieldsSubmitted: submittedCount,
      usedEmailEntryKey: resolvedEmailKey || undefined,
      emailFieldStatus,
      errorMessage: `Google Form submission failed with HTTP ${resp.status}.`,
    };
  } finally {
    clearTimeout(timer);
  }
}
