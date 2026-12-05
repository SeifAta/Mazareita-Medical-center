import type {
  OpenFdaCandidate,
  PubMedCitation,
  PubMedEvidenceBundle,
} from '../src/types/clinical.ts';
import {
  normalizeArabicDigitsToLatin,
  resolveArabicDrugAlias,
} from './egyptianDialect.ts';

const OPENFDA_BASE = (process.env.OPENFDA_API_BASE || 'https://api.fda.gov').replace(/\/+$/, '');
const OPENFDA_API_KEY = process.env.OPENFDA_API_KEY || '';
const OPENFDA_MCP_URL = process.env.OPENFDA_MCP_URL || '';

const PUBMED_BASE = (
  process.env.PUBMED_API_BASE || 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/'
).replace(/\/?$/, '/');
const NCBI_API_KEY = process.env.NCBI_API_KEY || '';
const NCBI_TOOL_EMAIL = process.env.NCBI_TOOL_EMAIL || 'clinical-docs-workbench@example.org';

const CLINICAL_TABLES_ICD10 = 'https://clinicaltables.nlm.nih.gov/api/icd10cm/v3/search';

const EXTERNAL_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_EXTERNAL_CACHE_ENTRIES = 250;

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

function readCache<T>(map: Map<string, CacheEntry<T>>, key: string): T | null {
  const hit = map.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    map.delete(key);
    return null;
  }
  return hit.value;
}

function writeCache<T>(map: Map<string, CacheEntry<T>>, key: string, value: T): void {
  if (map.size >= MAX_EXTERNAL_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, { expiresAt: Date.now() + EXTERNAL_CACHE_TTL_MS, value });
}

const openFdaCache = new Map<
  string,
  CacheEntry<{
    candidates: OpenFdaCandidate[];
    source: string;
    queryUrl: string;
    serviceError?: string;
  }>
>();
const icd10Cache = new Map<
  string,
  CacheEntry<{
    matches: Array<{ code: string; description: string }>;
    source: string;
    codingSystemVersion: string;
    serviceError?: string;
  }>
>();
const pubmedCache = new Map<string, CacheEntry<PubMedEvidenceBundle>>();

let lastPubMedCallAt = 0;

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 9000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function cleanArray(val: unknown, maxItems = 3, maxLen = 380): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .slice(0, maxItems)
    .map((s) => {
      const cleaned = s.replace(/\s+/g, ' ').trim();
      return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}…` : cleaned;
    });
}

function sanitizeFdaTerm(raw: string): string {
  return raw
    .replace(/["\\]/g, ' ')
    .replace(/[^\p{L}\p{N}\s.-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function mapOpenFdaResult(record: Record<string, unknown>): OpenFdaCandidate {
  const openfda = (record.openfda || {}) as Record<string, unknown>;
  const brandNames = cleanArray(openfda.brand_name, 3, 120);
  const genericNames = cleanArray(openfda.generic_name, 3, 120);
  const substances = cleanArray(openfda.substance_name, 6, 120);
  const activeIngredientRaw = cleanArray(record.active_ingredient, 4, 180);
  const routes = cleanArray(openfda.route, 3, 80);
  const dosageForms = cleanArray(openfda.dosage_form, 3, 80);
  const manufacturers = cleanArray(openfda.manufacturer_name, 2, 120);
  const setIds = cleanArray(openfda.spl_set_id, 1, 80);

  const activeIngredients =
    substances.length > 0 ? substances : activeIngredientRaw.length > 0 ? activeIngredientRaw : genericNames;

  // Attempt to extract strength string from dosage_and_administration or spl_product_data_elements
  const splElements = cleanArray(record.spl_product_data_elements, 1, 200)[0] || '';
  const strengthMatch = splElements.match(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|%|IU|mEq)(?:\/\d*(?:\.\d+)?\s*(?:ml|g))?/gi);

  return {
    setId: setIds[0] || String(record.id || Math.random().toString(36).slice(2, 10)),
    brandName: brandNames[0] || '',
    genericName: genericNames[0] || '',
    activeIngredients,
    route: routes.join(', '),
    dosageForm: dosageForms.join(', '),
    strength: strengthMatch ? Array.from(new Set(strengthMatch)).slice(0, 3).join(' / ') : '',
    manufacturer: manufacturers[0] || '',
    effectiveTime: typeof record.effective_time === 'string' ? record.effective_time : '',
    warnings: cleanArray(record.boxed_warning ?? record.warnings ?? record.warnings_and_cautions, 2, 420),
    contraindications: cleanArray(record.contraindications, 2, 360),
    adverseReactions: cleanArray(record.adverse_reactions, 2, 360),
    drugInteractions: cleanArray(record.drug_interactions, 2, 360),
    indicationsAndUsage: cleanArray(record.indications_and_usage, 2, 360),
  };
}

/**
 * Optional OpenFDA MCP adapter: only invoked if OPENFDA_MCP_URL is configured.
 * Falls back cleanly to official OpenFDA REST API without fabricating endpoints.
 */
async function tryOpenFdaMcp(queryTerm: string): Promise<OpenFdaCandidate[] | null> {
  if (!OPENFDA_MCP_URL) return null;
  try {
    const parsed = new URL(OPENFDA_MCP_URL);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;

    const resp = await fetchWithTimeout(
      parsed.toString(),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: Date.now(),
          method: 'tools/call',
          params: {
            name: 'search_drug_labels',
            arguments: { query: queryTerm, limit: 5 },
          },
        }),
      },
      7000
    );
    if (!resp.ok) return null;
    const payload = (await resp.json()) as { result?: { results?: Array<Record<string, unknown>> } };
    if (Array.isArray(payload?.result?.results)) {
      return payload.result.results.map(mapOpenFdaResult);
    }
    return null;
  } catch {
    return null;
  }
}

const INN_TO_USAN_SYNONYMS: Record<string, string> = {
  paracetamol: 'acetaminophen',
  salbutamol: 'albuterol',
  adrenaline: 'epinephrine',
  noradrenaline: 'norepinephrine',
  frusemide: 'furosemide',
  glibenclamide: 'glyburide',
  lignocaine: 'lidocaine',
  amoxycillin: 'amoxicillin',
  pethidine: 'meperidine',
  ciclosporin: 'cyclosporine',
};

function stripDosageTokens(term: string): string {
  return term
    .replace(/\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|gm|ml|iu|meq|%)\b/gi, ' ')
    .replace(/\b(?:tab|tabs|tablet|tablets|cap|caps|capsule|capsules|syrup|susp|suspension|inj|injection|cream|ointment|drops|inhaler|spray|xr|sr|er|cr|mr|od|bd|bid|tid|qid|prn|po|iv|im|sc)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export async function lookupOpenFdaDrug(params: {
  brandOrTerm: string;
  innCandidate?: string;
}): Promise<{
  candidates: OpenFdaCandidate[];
  source: string;
  queryUrl: string;
  retrievalDate: string;
  serviceError?: string;
}> {
  const retrievalDate = new Date().toISOString();
  const arabicAlias =
    resolveArabicDrugAlias(params.brandOrTerm) ||
    resolveArabicDrugAlias(params.innCandidate || '');

  const normalizedBrandInput = normalizeArabicDigitsToLatin(params.brandOrTerm);
  const normalizedInnInput = normalizeArabicDigitsToLatin(params.innCandidate || '');

  const cleanBrand = stripDosageTokens(
    sanitizeFdaTerm(arabicAlias?.brandLatin || normalizedBrandInput)
  );
  const cleanInn = stripDosageTokens(
    sanitizeFdaTerm(arabicAlias?.inn || normalizedInnInput)
  );
  const usanAlias =
    arabicAlias?.usan ||
    (cleanInn ? INN_TO_USAN_SYNONYMS[cleanInn.toLowerCase()] || '' : '');

  if (!cleanBrand && !cleanInn) {
    return {
      candidates: [],
      source: 'OpenFDA REST API (https://api.fda.gov/drug/label.json)',
      queryUrl: `${OPENFDA_BASE}/drug/label.json`,
      retrievalDate,
    };
  }

  const cacheKey = `${cleanBrand.toLowerCase()}|${cleanInn.toLowerCase()}|${usanAlias.toLowerCase()}`;
  const cachedFda = readCache(openFdaCache, cacheKey);
  if (cachedFda) {
    return {
      ...cachedFda,
      retrievalDate,
    };
  }

  // Optional MCP bridge if explicitly configured
  const mcpResults = await tryOpenFdaMcp(cleanBrand || cleanInn);
  if (mcpResults && mcpResults.length > 0) {
    const result = {
      candidates: mcpResults,
      source: 'OpenFDA MCP Integration Layer',
      queryUrl: `${OPENFDA_BASE}/drug/label.json`,
    };
    writeCache(openFdaCache, cacheKey, result);
    return { ...result, retrievalDate };
  }

  const queries: string[] = [];
  if (cleanBrand) {
    queries.push(`openfda.brand_name.exact:"${cleanBrand}"`);
    queries.push(`openfda.brand_name:"${cleanBrand}"`);
  }
  if (cleanInn) {
    queries.push(`openfda.generic_name:"${cleanInn}"`);
    queries.push(`openfda.substance_name:"${cleanInn}"`);
  }
  if (usanAlias && usanAlias.toLowerCase() !== cleanInn.toLowerCase()) {
    queries.push(`openfda.generic_name:"${usanAlias}"`);
  }
  if (cleanBrand && !cleanInn) {
    queries.push(`openfda.generic_name:"${cleanBrand}"`);
  }

  const uniqueQueries = Array.from(new Set(queries)).slice(0, 4);
  const queryAttempts = await Promise.all(
    uniqueQueries.map(async (searchExpr) => {
      const publicUrl = new URL(`${OPENFDA_BASE}/drug/label.json`);
      publicUrl.searchParams.set('search', searchExpr);
      publicUrl.searchParams.set('limit', '5');
      const publicUrlStr = publicUrl.toString();

      const fetchUrl = new URL(publicUrlStr);
      if (OPENFDA_API_KEY) {
        fetchUrl.searchParams.set('api_key', OPENFDA_API_KEY);
      }

      try {
        const resp = await fetchWithTimeout(fetchUrl.toString(), { method: 'GET' }, 4500);
        if (resp.status === 404) {
          return { candidates: [] as OpenFdaCandidate[], queryUrl: publicUrlStr, error: '' };
        }
        if (!resp.ok) {
          return {
            candidates: [] as OpenFdaCandidate[],
            queryUrl: publicUrlStr,
            error: `OpenFDA HTTP ${resp.status}`,
          };
        }
        const data = (await resp.json()) as { results?: Array<Record<string, unknown>> };
        const candidates = Array.isArray(data.results) ? data.results.map(mapOpenFdaResult) : [];
        return { candidates, queryUrl: publicUrlStr, error: '' };
      } catch (err) {
        return {
          candidates: [] as OpenFdaCandidate[],
          queryUrl: publicUrlStr,
          error: err instanceof Error ? err.message : 'Network timeout',
        };
      }
    })
  );

  const bestHit = queryAttempts.find((a) => a.candidates.length > 0);
  if (bestHit) {
    const result = {
      candidates: bestHit.candidates,
      source: 'OpenFDA REST API (https://api.fda.gov/drug/label.json)',
      queryUrl: bestHit.queryUrl,
    };
    writeCache(openFdaCache, cacheKey, result);
    return { ...result, retrievalDate };
  }

  const firstErr = queryAttempts.find((a) => Boolean(a.error))?.error;
  const emptyResult = {
    candidates: [] as OpenFdaCandidate[],
    source: 'OpenFDA REST API (https://api.fda.gov/drug/label.json)',
    queryUrl: queryAttempts[0]?.queryUrl || `${OPENFDA_BASE}/drug/label.json`,
    serviceError: firstErr || undefined,
  };
  if (!firstErr) {
    writeCache(openFdaCache, cacheKey, emptyResult);
  }
  return { ...emptyResult, retrievalDate };
}

export async function searchIcd10Registry(
  term: string,
  maxList = 8
): Promise<{
  matches: Array<{ code: string; description: string }>;
  source: string;
  codingSystemVersion: string;
  serviceError?: string;
}> {
  const cleanTerm = term.trim();
  if (!cleanTerm) {
    return {
      matches: [],
      source: 'NLM Clinical Table Search Service (ICD-10-CM)',
      codingSystemVersion: 'ICD-10-CM (NLM v3)',
    };
  }

  const clampedMax = Math.min(Math.max(maxList, 1), 25);
  const icdCacheKey = `${cleanTerm.toLowerCase()}|${clampedMax}`;
  const cachedIcd = readCache(icd10Cache, icdCacheKey);
  if (cachedIcd) {
    return cachedIcd;
  }

  const url = new URL(CLINICAL_TABLES_ICD10);
  url.searchParams.set('sf', 'code,name');
  url.searchParams.set('df', 'code,name');
  url.searchParams.set('terms', cleanTerm);
  url.searchParams.set('maxList', String(clampedMax));

  try {
    const resp = await fetchWithTimeout(url.toString(), { method: 'GET' }, 4500);
    if (!resp.ok) {
      return {
        matches: [],
        source: 'NLM Clinical Table Search Service (ICD-10-CM)',
        codingSystemVersion: 'ICD-10-CM (NLM v3)',
        serviceError: `NLM ICD-10 API HTTP ${resp.status}`,
      };
    }
    const data = (await resp.json()) as unknown[];
    const rows = Array.isArray(data[3]) ? (data[3] as unknown[][]) : [];
    const matches = rows
      .filter((r) => Array.isArray(r) && typeof r[0] === 'string' && typeof r[1] === 'string')
      .map((r) => ({ code: String(r[0]), description: String(r[1]) }));

    const result = {
      matches,
      source: 'NLM Clinical Table Search Service (ICD-10-CM)',
      codingSystemVersion: 'ICD-10-CM (NLM v3)',
    };
    writeCache(icd10Cache, icdCacheKey, result);
    return result;
  } catch (err) {
    return {
      matches: [],
      source: 'NLM Clinical Table Search Service (ICD-10-CM)',
      codingSystemVersion: 'ICD-10-CM (NLM v3)',
      serviceError: err instanceof Error ? err.message : 'Network error',
    };
  }
}

async function throttlePubMed(): Promise<void> {
  const minIntervalMs = NCBI_API_KEY ? 100 : 250;
  const elapsed = Date.now() - lastPubMedCallAt;
  if (elapsed < minIntervalMs) {
    await new Promise((resolve) => setTimeout(resolve, minIntervalMs - elapsed));
  }
  lastPubMedCallAt = Date.now();
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseAbstractsFromEfetchXml(xml: string): Map<string, string> {
  const map = new Map<string, string>();
  const articleBlocks = xml.match(/<PubmedArticle>[\s\S]*?<\/PubmedArticle>/g) || [];
  for (const block of articleBlocks) {
    const pmidMatch = block.match(/<PMID[^>]*>(\d+)<\/PMID>/);
    if (!pmidMatch) continue;
    const pmid = pmidMatch[1];
    const abstractParts = Array.from(
      block.matchAll(/<AbstractText(?:\s+Label="([^"]+)")?[^>]*>([\s\S]*?)<\/AbstractText>/g)
    ).map((m) => {
      const label = m[1] ? `${m[1]}: ` : '';
      return `${label}${decodeXmlEntities(m[2])}`;
    });
    if (abstractParts.length > 0) {
      map.set(pmid, abstractParts.join(' '));
    }
  }
  return map;
}

export async function searchPubMedEvidence(query: string): Promise<PubMedEvidenceBundle> {
  const retrievalDate = new Date().toISOString();
  const cleanQuery = query.trim();

  if (!cleanQuery) {
    return {
      searchQuery: '',
      retrievalDate,
      source: 'NCBI PubMed E-utilities (esearch / esummary / efetch)',
      status: 'idle',
      citations: [],
      aiInterpretationEn: '',
      aiInterpretationAr: '',
    };
  }

  const cachedPubmed = readCache(pubmedCache, cleanQuery.toLowerCase());
  if (cachedPubmed) {
    return {
      ...cachedPubmed,
      retrievalDate,
    };
  }

  try {
    await throttlePubMed();
    const esearchUrl = new URL(`${PUBMED_BASE}esearch.fcgi`);
    esearchUrl.searchParams.set('db', 'pubmed');
    esearchUrl.searchParams.set('term', cleanQuery);
    esearchUrl.searchParams.set('retmax', '5');
    esearchUrl.searchParams.set('sort', 'relevance');
    esearchUrl.searchParams.set('retmode', 'json');
    esearchUrl.searchParams.set('tool', 'sanad_clinical_dashboard');
    esearchUrl.searchParams.set('email', NCBI_TOOL_EMAIL);
    if (NCBI_API_KEY) esearchUrl.searchParams.set('api_key', NCBI_API_KEY);

    const searchResp = await fetchWithTimeout(esearchUrl.toString(), { method: 'GET' }, 5500);
    if (!searchResp.ok) {
      return {
        searchQuery: cleanQuery,
        retrievalDate,
        source: 'NCBI PubMed E-utilities (esearch / esummary / efetch)',
        status: 'service_unavailable',
        errorMessage: `PubMed esearch HTTP ${searchResp.status}`,
        citations: [],
        aiInterpretationEn: '',
        aiInterpretationAr: '',
      };
    }

    const searchJson = (await searchResp.json()) as {
      esearchresult?: { idlist?: string[] };
    };
    const pmids = (searchJson.esearchresult?.idlist || []).slice(0, 5);
    if (pmids.length === 0) {
      const noResBundle: PubMedEvidenceBundle = {
        searchQuery: cleanQuery,
        retrievalDate,
        source: 'NCBI PubMed E-utilities (esearch / esummary / efetch)',
        status: 'no_results',
        citations: [],
        aiInterpretationEn: '',
        aiInterpretationAr: '',
      };
      writeCache(pubmedCache, cleanQuery.toLowerCase(), noResBundle);
      return noResBundle;
    }

    // Fetch bibliographic summaries & abstracts concurrently after esearch
    await throttlePubMed();
    const esummaryUrl = new URL(`${PUBMED_BASE}esummary.fcgi`);
    esummaryUrl.searchParams.set('db', 'pubmed');
    esummaryUrl.searchParams.set('id', pmids.join(','));
    esummaryUrl.searchParams.set('retmode', 'json');
    esummaryUrl.searchParams.set('tool', 'sanad_clinical_dashboard');
    esummaryUrl.searchParams.set('email', NCBI_TOOL_EMAIL);
    if (NCBI_API_KEY) esummaryUrl.searchParams.set('api_key', NCBI_API_KEY);

    const efetchUrl = new URL(`${PUBMED_BASE}efetch.fcgi`);
    efetchUrl.searchParams.set('db', 'pubmed');
    efetchUrl.searchParams.set('id', pmids.join(','));
    efetchUrl.searchParams.set('retmode', 'xml');
    efetchUrl.searchParams.set('tool', 'sanad_clinical_dashboard');
    efetchUrl.searchParams.set('email', NCBI_TOOL_EMAIL);
    if (NCBI_API_KEY) efetchUrl.searchParams.set('api_key', NCBI_API_KEY);

    const [summaryResp, efetchResp] = await Promise.all([
      fetchWithTimeout(esummaryUrl.toString(), { method: 'GET' }, 5500),
      fetchWithTimeout(efetchUrl.toString(), { method: 'GET' }, 6000),
    ]);

    const summaryJson = summaryResp.ok
      ? ((await summaryResp.json()) as { result?: Record<string, Record<string, unknown>> })
      : { result: {} };
    const efetchXml = efetchResp.ok ? await efetchResp.text() : '';
    const abstractMap = parseAbstractsFromEfetchXml(efetchXml);

    const citations: PubMedCitation[] = pmids.map((pmid) => {
      const doc = (summaryJson.result?.[pmid] || {}) as Record<string, unknown>;
      const rawAuthors = Array.isArray(doc.authors) ? (doc.authors as Array<{ name?: string }>) : [];
      const authors = rawAuthors
        .map((a) => a?.name)
        .filter((n): n is string => Boolean(n))
        .slice(0, 5);
      const pubTypes = Array.isArray(doc.pubtype) ? (doc.pubtype as string[]) : [];
      const pubDateStr = typeof doc.pubdate === 'string' ? doc.pubdate : '';
      const yearMatch = pubDateStr.match(/\b(19|20)\d{2}\b/);

      return {
        pmid,
        title: typeof doc.title === 'string' ? decodeXmlEntities(doc.title) : `PubMed Article ${pmid}`,
        authors,
        journal: typeof doc.fulljournalname === 'string'
          ? doc.fulljournalname
          : typeof doc.source === 'string'
            ? doc.source
            : 'PubMed Indexed Journal',
        pubYear: yearMatch ? yearMatch[0] : pubDateStr,
        abstractText: abstractMap.get(pmid) || '',
        pubmedUrl: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
        retrievalDate,
        studyTypeHint: pubTypes.slice(0, 2).join(', '),
      };
    });

    const loadedBundle: PubMedEvidenceBundle = {
      searchQuery: cleanQuery,
      retrievalDate,
      source: 'NCBI PubMed E-utilities (esearch / esummary / efetch)',
      status: 'loaded',
      citations,
      aiInterpretationEn: '',
      aiInterpretationAr: '',
    };
    writeCache(pubmedCache, cleanQuery.toLowerCase(), loadedBundle);
    return loadedBundle;
  } catch (err) {
    return {
      searchQuery: cleanQuery,
      retrievalDate,
      source: 'NCBI PubMed E-utilities (esearch / esummary / efetch)',
      status: 'service_unavailable',
      errorMessage: err instanceof Error ? err.message : 'PubMed request failed',
      citations: [],
      aiInterpretationEn: '',
      aiInterpretationAr: '',
    };
  }
}
