import { LectureTopic, SmleSettings } from '../types/smle';
import { createDefaultSmleSettings, createNewFsrsState } from '../lib/fsrs';
import { addDays } from './habitEngine';

export interface SmleSeedBundle {
  lectures: LectureTopic[];
  settings: SmleSettings;
}

/** Deterministic IDs for built-in demo/preview SMLE lectures. Never includes user lectures. */
export const SEED_LECTURE_IDS = [
  'smle_hf_mgmt',
  'smle_dka_protocol',
  'smle_preeclampsia',
  'smle_appendicitis',
  'smle_peds_asthma',
  'smle_mdd_ssri',
] as const;

const SEED_LECTURE_ID_SET = new Set<string>(SEED_LECTURE_IDS);

export function isSeedLectureId(lectureId: string): boolean {
  return SEED_LECTURE_ID_SET.has(lectureId);
}

/**
 * Deterministic SMLE medical lecture seed bundle showcasing all decay tiers:
 * Critical (<70% Red), Fading (70-84% Amber), Fresh (>=85% Green), and New.
 */
export function createDeterministicSmleSeed(todayKey: string): SmleSeedBundle {
  const settings = createDefaultSmleSettings(todayKey);

  const lectures: LectureTopic[] = [
    {
      id: 'smle_hf_mgmt',
      title: 'Heart Failure Management (HFrEF & Acute Decompensated HF)',
      specialty: 'Internal Medicine',
      highYieldNotes:
        '• Four pillars of HFrEF mortality benefit: ARNI/ACEi, Beta-blocker (carvedilol/bisoprolol/metoprolol succinate), MRA (spironolactone), SGLT2i.\n• Loop diuretics relieve congestion but do not reduce mortality.\n• Acute pulmonary edema: Upright position, O2 if SpO2 <90%, IV furosemide, nitroglycerin if SBP >110.\n• Avoid non-DHP CCBs & NSAIDs in HFrEF.',
      resourceLink: '',
      fsrs: {
        due: addDays(todayKey, -10),
        stability: 5.5,
        difficulty: 6.1,
        elapsed_days: 5,
        scheduled_days: 9,
        reps: 2,
        lapses: 0,
        state: 'review',
        last_review: addDays(todayKey, -29), // R = 1/(1 + 29/(9*5.5)) ≈ 63% (Red)
      },
      reviewHistory: [
        {
          date: addDays(todayKey, -29),
          rating: 3,
          mode: 'blurt',
          blurtText: 'GDMT 4 pillars: ARNI, BB, MRA, SGLT2i. Furosemide for symptoms only.',
          retrievabilityAtReview: null,
        },
      ],
      createdAtKey: addDays(todayKey, -40),
    },
    {
      id: 'smle_dka_protocol',
      title: 'Diabetic Ketoacidosis (DKA) & HHS Protocol',
      specialty: 'Internal Medicine',
      highYieldNotes:
        '• Diagnostic triad: Glucose >250 mg/dL, pH <7.3 / HCO3 <18, positive serum/urine ketones, high anion gap.\n• First step: Aggressive IV 0.9% NaCl fluid resuscitation.\n• Check K+ BEFORE insulin! If K+ <3.3, hold insulin and replete K+ first.\n• Switch to D5½NS when glucose <200–250 while continuing insulin until anion gap closes.',
      resourceLink: '',
      fsrs: {
        due: addDays(todayKey, -2),
        stability: 10.2,
        difficulty: 5.4,
        elapsed_days: 8,
        scheduled_days: 16,
        reps: 3,
        lapses: 0,
        state: 'review',
        last_review: addDays(todayKey, -21), // R = 1/(1 + 21/(9*10.2)) ≈ 81% (Amber)
      },
      reviewHistory: [
        {
          date: addDays(todayKey, -21),
          rating: 3,
          mode: 'qbank',
          qbankCorrect: 8,
          qbankTotal: 10,
          qbankScore: 80,
          retrievabilityAtReview: 84,
        },
      ],
      createdAtKey: addDays(todayKey, -45),
    },
    {
      id: 'smle_preeclampsia',
      title: 'Pre-eclampsia, Eclampsia & HELLP Syndrome',
      specialty: 'OB/GYN',
      highYieldNotes:
        '• BP ≥140/90 after 20 weeks + proteinuria (≥300 mg/24h or P/C ≥0.3) or end-organ damage.\n• Severe features: BP ≥160/110, platelets <100k, Cr >1.1, AST/ALT ≥2× normal, pulmonary edema, visual/CNS symptoms.\n• Seizure prophylaxis & treatment: IV Magnesium Sulfate (monitor patellar reflexes, RR, UOP; antidote: Calcium gluconate).\n• Definitive treatment: Delivery (≥37w without severe features, ≥34w with severe features).',
      resourceLink: '',
      fsrs: {
        due: addDays(todayKey, -1),
        stability: 12.4,
        difficulty: 5.8,
        elapsed_days: 10,
        scheduled_days: 20,
        reps: 3,
        lapses: 0,
        state: 'review',
        last_review: addDays(todayKey, -30), // R = 1/(1 + 30/(9*12.4)) ≈ 79% (Amber)
      },
      reviewHistory: [
        {
          date: addDays(todayKey, -30),
          rating: 2,
          mode: 'blurt',
          blurtText: 'MgSO4 for seizure prophylaxis, calcium gluconate antidote, labetalol/hydralazine/nifedipine for acute BP.',
          retrievabilityAtReview: 76,
        },
      ],
      createdAtKey: addDays(todayKey, -50),
    },
    {
      id: 'smle_appendicitis',
      title: 'Acute Appendicitis & Surgical Acute Abdomen',
      specialty: 'Surgery',
      highYieldNotes:
        '• Classic migratory periumbilical → RLQ pain (McBurney point), anorexia, low-grade fever, Rovsing/Psoas/Obturator signs.\n• Imaging: Ultrasound first in children & pregnant patients; CT abdomen/pelvis with contrast in non-pregnant adults.\n• Perforated with localized abscess (>3cm): IV antibiotics + percutaneous drainage → interval appendectomy.',
      resourceLink: '',
      fsrs: {
        due: addDays(todayKey, 18),
        stability: 22.5,
        difficulty: 4.5,
        elapsed_days: 12,
        scheduled_days: 36,
        reps: 4,
        lapses: 0,
        state: 'review',
        last_review: addDays(todayKey, -10), // R = 1/(1 + 10/(9*22.5)) ≈ 95% (Green)
      },
      reviewHistory: [
        {
          date: addDays(todayKey, -10),
          rating: 4,
          mode: 'qbank',
          qbankCorrect: 9,
          qbankTotal: 10,
          qbankScore: 90,
          retrievabilityAtReview: 88,
        },
      ],
      createdAtKey: addDays(todayKey, -60),
    },
    {
      id: 'smle_peds_asthma',
      title: 'Pediatric Asthma Exacerbation & Stepwise Controller Therapy',
      specialty: 'Pediatrics',
      highYieldNotes:
        '• Mild-moderate exacerbation: SABA (albuterol) q20min ×3 + systemic corticosteroids (prednisolone/dexamethasone).\n• Severe / impending respiratory failure: Add ipratropium bromide, IV MgSO4, consider NIV/intubation; silent chest & normal/rising CO2 are red flags.\n• Stepwise maintenance: Low-dose ICS is cornerstone for persistent asthma.',
      resourceLink: '',
      fsrs: createNewFsrsState(todayKey),
      reviewHistory: [],
      createdAtKey: addDays(todayKey, -3),
    },
    {
      id: 'smle_mdd_ssri',
      title: 'Major Depressive Disorder, Suicide Risk & SSRI Pharmacology',
      specialty: 'Psychiatry',
      highYieldNotes:
        '• SIGECAPS: ≥5 symptoms for ≥2 weeks including depressed mood or anhedonia.\n• Always screen for mania/hypomania before starting SSRIs (avoid triggering bipolar switch).\n• First-line: SSRIs (sertraline preferred in post-MI/pregnancy/elderly; fluoxetine in adolescents). Full response takes 4–6 weeks.\n• Serotonin syndrome: clonus, hyperreflexia, autonomic instability → cyproheptadine.',
      resourceLink: '',
      fsrs: createNewFsrsState(todayKey),
      reviewHistory: [],
      createdAtKey: addDays(todayKey, -1),
    },
  ];

  return { lectures, settings };
}
