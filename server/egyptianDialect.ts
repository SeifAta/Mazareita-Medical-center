/**
 * Egyptian Arabic (العامية المصرية) Clinical Dialect Knowledge & Normalization Utilities.
 * Bridges Egyptian colloquial symptom phrasing, dosing schedules, Franco-Arabic,
 * and local brand drug names to clinical INN / OpenFDA / ICD-10 concepts.
 */

export const EGYPTIAN_CLINICAL_GLOSSARY_PROMPT = `
EGYPTIAN ARABIC DIALECT (العامية المصرية) CLINICAL COMPREHENSION GUIDE:
Clinicians and patients in Egypt frequently speak or write in Egyptian Arabic dialect, Franco-Arabic (Arabizi), or code-switch between Egyptian Arabic and English medical/drug terms. Interpret all Egyptian colloquialisms with high clinical accuracy:

1. Common Egyptian Colloquial Symptoms -> Clinical Meaning:
- نهجان / كرشة نفس / مش قادر ياخد نفسه / نفسه مقطوع -> Dyspnea / shortness of breath
- نهجان وهو نايم / بينهج لما ينام على ضهره -> Orthopnea (assess cardiac/pulmonary red flag)
- وجع في الصدر بيسمع في الكتف الشمال أو الضهر / حجر على صدري -> Anginal chest pain radiating to left shoulder/back (cardiac red flag)
- حرقان على الصدر / حموضة / وجع في فم المعدة -> Heartburn / GERD / epigastric burning (evaluate cardiac vs GI carefully)
- دوخة / هبوط / زغللة في العين / الدنيا بتلف بيا -> Dizziness / presyncope / blurred vision / vertigo
- مغص / لوية بطن / تقلصات / انتفاخ -> Abdominal colic / cramping / bloating
- ترجيع / بيرجع / غثيان / نفس غامة عليه -> Vomiting / nausea
- إسهال / بطنه ماشية / ليونة -> Diarrhea / loose stools
- حرقان في البول / تقطيع في البول / بيدخل الحمام كتير -> Dysuria / urinary hesitancy / urinary frequency
- تكسير في الجسم / همدان / جسمي مكسر / سخونية / رعشة -> Myalgia / malaise / fatigue / fever / rigors
- كحة ناشفة / كحة ببلغم / تزييق أو صفارة في الصدر -> Dry cough / productive cough / wheezing
- رشح / زكام / وجع في الزور / بلعوم -> Rhinorrhea / nasal congestion / sore throat
- ورم في الرجلين / رجليه مورمة -> Lower limb / pedal edema
- تنميل / شكشكة / خدلان في الإيد أو الرجل -> Paresthesia / tingling / numbness
- تقل في اللسان / بقه معوج / ضعف في نص الجسم -> Slurred speech / facial droop / hemiparesis (urgent stroke red flag)
- السكر بيعلى / السكر واقع / هبوط سكر -> Hyperglycemia / hypoglycemia
- الضغط عالي / الضغط واطي / صداع في القفا -> Hypertension / hypotension / occipital headache
- خفقان / رفرفة في القلب / قلبه بيرفرف -> Palpitations

2. Egyptian Dosing, Formulations & Schedule Terms:
- برشام / حباية / قرص / كبسولة -> Tablet / pill / capsule
- شراب / معلقة كبيرة / معلقة صغيرة -> Syrup / 15 mL / 5 mL
- لبوس -> Suppository
- حقنة عضل / حقنة وريد / محلول -> IM injection / IV injection / IV infusion
- نقط / بخاخة / مرهم / كريم / فوار -> Drops / inhaler or spray / ointment / cream / effervescent sachet
- على الريق -> Fasting / before breakfast
- قبل الأكل بنص ساعة / بعد الأكل -> 30 min before meals (AC) / after meals (PC)
- الصبح وبالليل / كل ٨ ساعات / كل ١٢ ساعة / عند اللزوم / يوم بعد يوم -> BID / TID / q12h / PRN / every other day
- حساسية من البنسلين / جسمه بيهرش من الدوا -> Drug allergy (must trigger safety check against cross-reactive beta-lactams like Augmentin/Amoxicillin!)

3. Egyptian Brand Medications (Arabic Script / Franco / Brand -> Latin Brand & INN):
- بنادول / بنادول إكسترا / سيتال / أبیمول -> Panadol / Cetal / Abimol (INN: Paracetamol / Acetaminophen)
- أوجمنتين / كيورام / هاي بيوتك / ميجاموكس -> Augmentin / Curam / Hibiotic (INN: Amoxicillin / Clavulanic acid)
- كونكور / بيزوكارد -> Concor (INN: Bisoprolol)
- جلوكوفاج / سيدوفاج -> Glucophage / Cidophage (INN: Metformin)
- فنتولين / فاركولين -> Ventolin / Farcolin (INN: Salbutamol / Albuterol)
- أنتينال / ستربتوكين -> Antinal (INN: Nifuroxazide)
- فلاجيل / أمريزول -> Flagyl / Amrizole (INN: Metronidazole)
- بروفين / سابوفين -> Brufen (INN: Ibuprofen)
- كتافلام / فولتارين / أولفين -> Cataflam / Voltaren (INN: Diclofenac)
- كونترولوك / بانتوزول / زوركال -> Controloc / Pantozol (INN: Pantoprazole)
- نيكسيوم -> Nexium (INN: Esomeprazole)
- نابيزول / أوميز -> Omeprazole
- زيرتك / تليفاست / كلاريتين -> Zyrtec (Cetirizine) / Telfast (Fexofenadine) / Claritine (Loratadine)
- أملور / نورفاسك / ألكابرس -> Amlor / Norvasc (INN: Amlodipine)
- تريتاس / ترايتاس -> Tritace (INN: Ramipril)
- أماريل / دياميكرون -> Amaryl (Glimepiride) / Diamicron (Gliclazide)
- لازكس -> Lasix (INN: Furosemide)
- بلافيكس -> Plavix (INN: Clopidogrel)
- أسبوسيد / أسبرين -> Aspocid / Aspirin (INN: Aspirin)
- ليبيتور / أتور -> Lipitor / Ator (INN: Atorvastatin)
- زيثروماكس / زيسروسين -> Zithromax (INN: Azithromycin)
- سيبروباي / سيبروفار / تافانيك -> Ciprobay (Ciprofloxacin) / Tavanic (Levofloxacin)
- لانتوس -> Lantus (Insulin glargine)

4. Franco-Arabic (Arabizi) & Code-Switching:
Clinicians may type notes like "el mareed byeshteky men nahagan w do5a men 3 ayam, pressure 150/95, taking concor 5mg". Decode numbers (2=أ/ء, 3=ع, 5=خ, 7=ح, 8=ق, 9=ص) and map cleanly without fabricating missing facts.
`;

export interface ArabicDrugMapping {
  brandLatin: string;
  inn: string;
  usan?: string;
}

const ARABIC_DRUG_ALIASES: Array<[RegExp, ArabicDrugMapping]> = [
  [/بنادول|سيتال|أبيمول|ابيمول|باراسيتامول/i, { brandLatin: 'Panadol', inn: 'Paracetamol', usan: 'Acetaminophen' }],
  [/أوجمنتين|اوجمنتين|كيورام|هاي\s*بيوتك|هايبوتك|ميجاموكس|اموكسيسيللين|أموكسيسيلين/i, { brandLatin: 'Augmentin', inn: 'Amoxicillin Clavulanate', usan: 'Amoxicillin' }],
  [/كونكور|بيزوكارد|بيسوبرولول/i, { brandLatin: 'Concor', inn: 'Bisoprolol' }],
  [/جلوكوفاج|سيدوفاج|ميتفورمين/i, { brandLatin: 'Glucophage', inn: 'Metformin' }],
  [/فنتولين|فينتولين|فاركولين|سالبيوتامول/i, { brandLatin: 'Ventolin', inn: 'Salbutamol', usan: 'Albuterol' }],
  [/أنتينال|انتينال|نيفوروكسازيد/i, { brandLatin: 'Antinal', inn: 'Nifuroxazide' }],
  [/فلاجيل|أمريزول|امريزول|ميترونيدازول/i, { brandLatin: 'Flagyl', inn: 'Metronidazole' }],
  [/بروفين|سابوفين|أيبوبروفين|ايبوبروفين/i, { brandLatin: 'Brufen', inn: 'Ibuprofen' }],
  [/كتافلام|فولتارين|أولفين|اولفين|ديكلوفيناك/i, { brandLatin: 'Cataflam', inn: 'Diclofenac' }],
  [/كونترولوك|بانتوزول|زوركال|بانتوبرازول/i, { brandLatin: 'Controloc', inn: 'Pantoprazole' }],
  [/نيكسيوم|إيزوميبرازول|ايزوميبرازول/i, { brandLatin: 'Nexium', inn: 'Esomeprazole' }],
  [/نابيزول|أوميز|اوميز|أوميبرازول|اوميبرازول/i, { brandLatin: 'Losec', inn: 'Omeprazole' }],
  [/زيرتك|سيتيريزين/i, { brandLatin: 'Zyrtec', inn: 'Cetirizine' }],
  [/تليفاست|فيكسوفينادين/i, { brandLatin: 'Telfast', inn: 'Fexofenadine' }],
  [/كلاريتين|لوراتادين/i, { brandLatin: 'Claritin', inn: 'Loratadine' }],
  [/أملور|املور|نورفاسك|ألكابرس|أملوديبين|املوديبين/i, { brandLatin: 'Norvasc', inn: 'Amlodipine' }],
  [/تريتاس|ترايتاس|راميبريل/i, { brandLatin: 'Tritace', inn: 'Ramipril' }],
  [/أماريل|اماريل|جليميبرايد/i, { brandLatin: 'Amaryl', inn: 'Glimepiride' }],
  [/دياميكرون|جليكلازيد/i, { brandLatin: 'Diamicron', inn: 'Gliclazide' }],
  [/لازكس|لازيكس|فيوروسيميد|فوروسيميد/i, { brandLatin: 'Lasix', inn: 'Furosemide' }],
  [/بلافيكس|كلوبيدوجريل/i, { brandLatin: 'Plavix', inn: 'Clopidogrel' }],
  [/أسبوسيد|اسبوسيد|أسبرين|اسبرين/i, { brandLatin: 'Aspirin', inn: 'Aspirin' }],
  [/ليبيتور|أتور|اتور|أتورفاستاتين|اتورفاستاتين/i, { brandLatin: 'Lipitor', inn: 'Atorvastatin' }],
  [/زيثروماكس|زيسروسين|أزيثرومايسين|ازيثرومايسين/i, { brandLatin: 'Zithromax', inn: 'Azithromycin' }],
  [/سيبروباي|سيبروفار|سيبروفلوكساسين/i, { brandLatin: 'Cipro', inn: 'Ciprofloxacin' }],
  [/تافانيك|ليفوفلوكساسين/i, { brandLatin: 'Levaquin', inn: 'Levofloxacin' }],
  [/لانتوس|أنسولين|انسولين/i, { brandLatin: 'Lantus', inn: 'Insulin Glargine' }],
  [/كابوتين|كابتوبريل/i, { brandLatin: 'Capoten', inn: 'Captopril' }],
  [/إيزوبتين|ايزوبتين|فيراباميل/i, { brandLatin: 'Isoptin', inn: 'Verapamil' }],
  [/ماريفان|وارفارين/i, { brandLatin: 'Coumadin', inn: 'Warfarin' }],
  [/بنسلين|بنسيللين/i, { brandLatin: 'Penicillin', inn: 'Penicillin' }],
];

export function resolveArabicDrugAlias(rawTerm: string): ArabicDrugMapping | null {
  const clean = (rawTerm || '').trim();
  if (!clean) return null;
  for (const [pattern, mapping] of ARABIC_DRUG_ALIASES) {
    if (pattern.test(clean)) {
      return mapping;
    }
  }
  return null;
}

export function normalizeArabicDigitsToLatin(text: string): string {
  return text.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}
