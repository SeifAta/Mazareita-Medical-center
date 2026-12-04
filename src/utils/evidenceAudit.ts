import type {
  AuditCheckResult,
  PubMedEvidenceBundle,
  StructuredClinicalRecord,
} from '../types/clinical.ts';

export function computeEvidenceCodingAudit(
  structured: StructuredClinicalRecord | null,
  pubmed: PubMedEvidenceBundle
): AuditCheckResult {
  const evFindings: string[] = [];
  const evEvidence: string[] = [];
  let evStatus: AuditCheckResult['status'] = 'PASS';

  const meds = structured?.medications || [];
  const icds = structured?.icd10Suggestions || [];

  const openFdaMatchedMeds = meds.filter(
    (m) =>
      m.verificationStatus === 'verified_openfda' ||
      (m.openFdaCandidates && m.openFdaCandidates.length > 0 && m.clinicianVerified)
  );
  const unconfirmedMeds = meds.filter((m) => !m.clinicianVerified);
  const nonOpenFdaMeds = meds.filter(
    (m) =>
      m.verificationStatus === 'ambiguous_needs_review' ||
      m.verificationStatus === 'inn_resolved_no_fda_match' ||
      m.verificationStatus === 'service_unavailable'
  );

  if (meds.length > 0) {
    evEvidence.push(
      `OpenFDA (https://api.fda.gov/drug/label.json) matched ${openFdaMatchedMeds.length}/${meds.length} medication(s); clinician-confirmed Brand-to-INN: ${meds.length - unconfirmedMeds.length}/${meds.length}.`
    );

    if (nonOpenFdaMeds.some((m) => !m.clinicianVerified)) {
      evStatus = 'WARNING';
      evFindings.push(
        `${nonOpenFdaMeds.filter((m) => !m.clinicianVerified).length} medication(s) require manual Brand-to-INN or local EDA verification (${nonOpenFdaMeds
          .filter((m) => !m.clinicianVerified)
          .map((m) => m.originalEntry)
          .join(', ')}).`
      );
    } else if (unconfirmedMeds.length > 0) {
      evStatus = 'WARNING';
      evFindings.push(
        `${unconfirmedMeds.length} OpenFDA-matched Brand-to-INN mapping(s) await clinician confirmation (${unconfirmedMeds
          .map((m) => m.originalEntry)
          .join(', ')}).`
      );
    }
  }

  const unconfirmedIcds = icds.filter((c) => !c.clinicianConfirmed);
  const unmappedIcds = icds.filter((c) => !c.validatedAgainstRegistry);
  if (unmappedIcds.length > 0) {
    evStatus = 'WARNING';
    evFindings.push(
      `${unmappedIcds.length} diagnostic concept(s) lack a validated NLM ICD-10-CM code.`
    );
  }
  if (icds.length > 0 && unconfirmedIcds.length > 0) {
    if (evStatus === 'PASS') evStatus = 'WARNING';
    evFindings.push(
      `${unconfirmedIcds.length} validated ICD-10 code(s) await explicit clinician approval.`
    );
  }
  if (icds.length > 0) {
    evEvidence.push(
      `NLM ICD-10-CM validated codes: ${icds.filter((c) => c.validatedAgainstRegistry).length}/${icds.length} (clinician-approved: ${icds.length - unconfirmedIcds.length}/${icds.length}).`
    );
  }

  if (pubmed.status === 'loaded') {
    evEvidence.push(`PubMed retrieved ${pubmed.citations.length} citation(s).`);
  } else if (pubmed.status === 'service_unavailable') {
    if (evStatus === 'PASS') evStatus = 'WARNING';
    evFindings.push('PubMed E-utilities unavailable during this check; literature unverified.');
  }

  return {
    id: 'evidence_coding_verification',
    titleAr: 'التدقيق الرابع — التحقق من الأدلة والترميز الدوائي والتشخيصي',
    titleEn: 'Audit 4 — Evidence & Coding Verification',
    status: evStatus,
    findings:
      evFindings.length > 0
        ? evFindings
        : [
            'All medication Brand-to-INN mappings (via OpenFDA https://api.fda.gov/drug/label.json) and validated ICD-10 codes are confirmed and approved.',
          ],
    supportingEvidence: evEvidence,
    recommendedCorrection:
      evStatus === 'PASS'
        ? 'All codes and references verified.'
        : 'Confirm OpenFDA Brand-to-INN mappings and approve validated ICD-10 codes.',
    clinicianActionRequired:
      evStatus === 'PASS'
        ? 'No further action needed.'
        : 'Use the "Confirm OpenFDA Brand-to-INN & Approve Validated ICD-10" button or review each item individually.',
  };
}
