import { AnkiDeckMapping, AnkiReviewCard } from '../types/anki';

export const DEFAULT_ANKI_DECKS: AnkiDeckMapping[] = [
  {
    deckName: 'SMLE::Internal Medicine',
    specialty: 'Internal Medicine',
    tagPrefix: '#SMLE::IM',
    totalCards: 1420,
    dueCards: 18,
  },
  {
    deckName: 'SMLE::General Surgery',
    specialty: 'Surgery',
    tagPrefix: '#SMLE::SURG',
    totalCards: 685,
    dueCards: 9,
  },
  {
    deckName: 'SMLE::Pediatrics',
    specialty: 'Pediatrics',
    tagPrefix: '#SMLE::PEDS',
    totalCards: 610,
    dueCards: 7,
  },
  {
    deckName: 'SMLE::OB-GYN',
    specialty: 'OB/GYN',
    tagPrefix: '#SMLE::OBGYN',
    totalCards: 540,
    dueCards: 6,
  },
  {
    deckName: 'SMLE::Psychiatry',
    specialty: 'Psychiatry',
    tagPrefix: '#SMLE::PSYCH',
    totalCards: 315,
    dueCards: 5,
  },
];

export const DEFAULT_PREVIEW_ANKI_CARDS: AnkiReviewCard[] = [
  {
    cardId: 900101,
    noteId: 800101,
    deckName: 'SMLE::Internal Medicine',
    specialty: 'Internal Medicine',
    tags: ['#SMLE::IM::Cardio::HF'],
    frontRaw:
      'In chronic HFrEF (LVEF <= 40%), the four foundational drug classes proven to reduce all-cause mortality are {{c1::ARNI (or ACEi), Beta-blocker, MRA, and SGLT2 inhibitor::4 mortality-reducing classes}}, whereas {{c1::loop diuretics (e.g., furosemide)::symptom-relief class}} improve volume overload without lowering mortality.',
    extraRaw:
      'High-Yield SMLE Pearl: Start GDMT early and titrate to target doses. Avoid non-dihydropyridine CCBs (verapamil/diltiazem) and NSAIDs in HFrEF. Hydralazine + isosorbide dinitrate is an alternative if ACEi/ARNI is contraindicated.',
    clozeOrdinal: 1,
    flagged: false,
    lapses: 3,
    intervalDays: 14,
    linkedLectureId: 'smle_hf_mgmt',
    source: 'preview',
  },
  {
    cardId: 900102,
    noteId: 800102,
    deckName: 'SMLE::Internal Medicine',
    specialty: 'Internal Medicine',
    tags: ['#SMLE::IM::Cardio::HF'],
    frontRaw:
      'Before starting {{c1::Sacubitril/Valsartan (ARNI)::drug class}} in a patient taking an ACE inhibitor, a mandatory {{c1::36-hour washout period::time window}} is required to prevent life-threatening {{c1::angioedema::adverse effect}}.',
    extraRaw:
      'No washout is needed when switching from an ARB to an ARNI — only when switching from an ACE inhibitor.',
    clozeOrdinal: 1,
    flagged: false,
    lapses: 1,
    intervalDays: 9,
    linkedLectureId: 'smle_hf_mgmt',
    source: 'preview',
  },
  {
    cardId: 900103,
    noteId: 800103,
    deckName: 'SMLE::Internal Medicine',
    specialty: 'Internal Medicine',
    tags: ['#SMLE::IM::Endo::DKA'],
    frontRaw:
      'In DKA management, if initial serum potassium is {{c1::< 3.3 mEq/L::threshold}}, you MUST {{c1::hold IV insulin and replete K+ first::immediate action}} to avoid fatal hypokalemic arrhythmias.',
    extraRaw:
      'First step in DKA is always aggressive IV 0.9% NaCl fluid resuscitation. Switch fluids to D5 0.45% NaCl once glucose falls below 200 mg/dL while continuing insulin until the anion gap closes.',
    clozeOrdinal: 1,
    flagged: false,
    lapses: 2,
    intervalDays: 11,
    linkedLectureId: 'smle_dka_hhs',
    source: 'preview',
  },
  {
    cardId: 900104,
    noteId: 800104,
    deckName: 'SMLE::OB-GYN',
    specialty: 'OB/GYN',
    tags: ['#SMLE::OBGYN::HTN::Preeclampsia'],
    frontRaw:
      'The drug of choice for seizure prophylaxis in pre-eclampsia with severe features is {{c1::IV Magnesium Sulfate::prophylaxis drug}}, and the earliest clinical sign of toxicity is {{c1::loss of deep tendon reflexes (DTRs)::first toxicity sign}}, treated with {{c1::IV Calcium Gluconate::antidote}}.',
    extraRaw:
      'Severe BP (>= 160/110 mmHg) requires rapid control with IV Labetalol, IV Hydralazine, or oral immediate-release Nifedipine. Definitive cure is delivery.',
    clozeOrdinal: 1,
    flagged: false,
    lapses: 1,
    intervalDays: 16,
    linkedLectureId: 'smle_preeclampsia',
    source: 'preview',
  },
  {
    cardId: 900105,
    noteId: 800105,
    deckName: 'SMLE::General Surgery',
    specialty: 'Surgery',
    tags: ['#SMLE::SURG::GI::Appendicitis'],
    frontRaw:
      'In suspected acute appendicitis, the preferred initial imaging modality in non-pregnant adults is {{c1::CT abdomen/pelvis with IV contrast::adult imaging}}, whereas in children and pregnant patients it is {{c1::right lower quadrant Ultrasound::first-line imaging}}.',
    extraRaw:
      'Classic progression: periumbilical visceral pain migrating to RLQ (McBurney point) as parietal peritoneum becomes inflamed. MRI without gadolinium is second-line in pregnancy if US is inconclusive.',
    clozeOrdinal: 1,
    flagged: false,
    lapses: 0,
    intervalDays: 21,
    linkedLectureId: 'smle_appendicitis',
    source: 'preview',
  },
  {
    cardId: 900106,
    noteId: 800106,
    deckName: 'SMLE::Pediatrics',
    specialty: 'Pediatrics',
    tags: ['#SMLE::PEDS::Pulm::Asthma'],
    frontRaw:
      'In an acute pediatric asthma exacerbation, a {{c1::normal or rising PaCO2::ABG red flag}} with a "silent chest" indicates {{c1::impending respiratory failure::critical diagnosis}} requiring immediate escalation and airway preparation.',
    extraRaw:
      'First-line acute therapy: nebulized SABA (albuterol) + systemic corticosteroids (oral prednisolone or IV methylprednisolone) + ipratropium bromide for moderate-severe exacerbations.',
    clozeOrdinal: 1,
    flagged: false,
    lapses: 0,
    intervalDays: 7,
    linkedLectureId: 'smle_peds_asthma',
    source: 'preview',
  },
  {
    cardId: 900107,
    noteId: 800107,
    deckName: 'SMLE::Psychiatry',
    specialty: 'Psychiatry',
    tags: ['#SMLE::PSYCH::Mood::MDD'],
    frontRaw:
      'First-line pharmacotherapy for Major Depressive Disorder is an {{c1::SSRI::first-line class}}, which typically requires {{c1::4 to 6 weeks::adequate trial duration}} at therapeutic dose before declaring treatment failure.',
    extraRaw:
      'Always screen for past manic/hypomanic episodes before starting an antidepressant (risk of precipitating mania in Bipolar Disorder).',
    clozeOrdinal: 1,
    flagged: false,
    lapses: 1,
    intervalDays: 12,
    linkedLectureId: 'smle_mdd_ssri',
    source: 'preview',
  },
];
