import {
  DEFAULT_ANKI_CONFIG,
  type AnkiBridgeConfig,
  type PcCard,
  type PcDeck,
  type PcModel,
  type PcNote,
  type QueuedEvent,
} from '../types/anki';
import { toLocalDateKey } from '../utils/habitEngine';
import type { BridgeDecks } from './ankiConnect';
import type { CollectionMeta, LocalAnkiProfile } from './ankiDb';

export const PREVIEW_PROFILE_ID = 'preview-profile';
export const PREVIEW_COLLECTION_ID = 'preview-collection';
export const PREVIEW_PROFILE_NAME = 'وضع المعاينة (Demo)';
export const PREVIEW_CLOSET_IMAGE = 'preview_closet_diagram.svg';
export const PREVIEW_NATIVE_IO_IMAGE = 'preview_native_io_diagram.svg';

export const PREVIEW_CARD_SHORTCUTS = [
  { cardId: 900001, label: 'AnKing Cloze' },
  { cardId: 900002, label: 'IO-one by one' },
  { cardId: 900003, label: 'Native IO' },
  { cardId: 900004, label: 'AI-MCQ' },
  { cardId: 900005, label: 'AI-Match' },
  { cardId: 900006, label: 'كتابة الإجابة' },
] as const;

export const PREVIEW_CLOSET_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="520" viewBox="0 0 800 520">
  <rect width="800" height="520" rx="20" fill="#FAF8F4"/>
  <rect x="18" y="18" width="764" height="484" rx="16" fill="#FFFFFF" stroke="#E7E5E4" stroke-width="2"/>
  <text x="400" y="64" text-anchor="middle" font-family="system-ui, sans-serif" font-size="24" font-weight="700" fill="#1C1917">Nephron Tubular Segments (Demo Schematic)</text>
  <text x="400" y="90" text-anchor="middle" font-family="system-ui, sans-serif" font-size="14" fill="#78716C">5 labeled regions aligned to Closet IO-one by one masks</text>

  <!-- Connector path -->
  <path d="M226 157 H260 M430 157 H464 M634 157 H690 V252 H110 V343 H156 M366 343 H420" fill="none" stroke="#A8A29E" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
  <polygon points="258,150 258,164 268,157" fill="#A8A29E"/>
  <polygon points="462,150 462,164 472,157" fill="#A8A29E"/>
  <polygon points="154,336 154,350 164,343" fill="#A8A29E"/>
  <polygon points="418,336 418,350 428,343" fill="#A8A29E"/>

  <!-- Box 0: x=56 y=120 w=170 h=74 -->
  <rect x="56" y="120" width="170" height="74" rx="12" fill="#FEF3C7" stroke="#D97706" stroke-width="2"/>
  <text x="141" y="151" text-anchor="middle" font-family="system-ui, sans-serif" font-size="16" font-weight="700" fill="#78350F">PCT</text>
  <text x="141" y="174" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="#92400E">SGLT2 / NHE3</text>

  <!-- Box 1: x=260 y=120 w=170 h=74 -->
  <rect x="260" y="120" width="170" height="74" rx="12" fill="#E0F2FE" stroke="#0284C7" stroke-width="2"/>
  <text x="345" y="151" text-anchor="middle" font-family="system-ui, sans-serif" font-size="16" font-weight="700" fill="#0C4A6E">Thin Desc. Loop</text>
  <text x="345" y="174" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="#0369A1">Water permeable</text>

  <!-- Box 2: x=464 y=120 w=170 h=74 -->
  <rect x="464" y="120" width="170" height="74" rx="12" fill="#FCE7F3" stroke="#DB2777" stroke-width="2"/>
  <text x="549" y="151" text-anchor="middle" font-family="system-ui, sans-serif" font-size="16" font-weight="700" fill="#831843">Thick Asc. Limb</text>
  <text x="549" y="174" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="#9D174D">NKCC2 (Loops)</text>

  <!-- Box 3: x=156 y=304 w=210 h=78 -->
  <rect x="156" y="304" width="210" height="78" rx="12" fill="#DCFCE7" stroke="#16A34A" stroke-width="2"/>
  <text x="261" y="337" text-anchor="middle" font-family="system-ui, sans-serif" font-size="16" font-weight="700" fill="#14532D">Early DCT</text>
  <text x="261" y="361" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="#166534">NCC (Thiazides)</text>

  <!-- Box 4: x=420 y=304 w=220 h=78 -->
  <rect x="420" y="304" width="220" height="78" rx="12" fill="#EDE9FE" stroke="#7C3AED" stroke-width="2"/>
  <text x="530" y="337" text-anchor="middle" font-family="system-ui, sans-serif" font-size="16" font-weight="700" fill="#4C1D95">Collecting Duct</text>
  <text x="530" y="361" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="#5B21B6">ENaC / AQP2 (ADH)</text>

  <text x="400" y="454" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="#78716C">Synthetic preview diagram · no real collection data</text>
</svg>`;

export const PREVIEW_NATIVE_IO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="520" viewBox="0 0 800 520">
  <rect width="800" height="520" rx="20" fill="#FAF8F4"/>
  <rect x="18" y="18" width="764" height="484" rx="16" fill="#FFFFFF" stroke="#E7E5E4" stroke-width="2"/>
  <text x="400" y="60" text-anchor="middle" font-family="system-ui, sans-serif" font-size="24" font-weight="700" fill="#1C1917">Cardiac Conduction Pathway (Demo Schematic)</text>
  <text x="400" y="84" text-anchor="middle" font-family="system-ui, sans-serif" font-size="14" fill="#78716C">Native IO masks: c1 grouped rects + c2 ellipse (Hide All, Guess One)</text>

  <!-- Connecting pathways -->
  <path d="M240 135 H310 M400 170 V290" fill="none" stroke="#DC2626" stroke-width="4" stroke-linecap="round"/>
  <path d="M400 225 C310 225 220 260 220 340 M400 225 C490 225 580 260 580 340" fill="none" stroke="#EA580C" stroke-width="3" stroke-dasharray="8 6"/>
  <polygon points="306,128 306,142 316,135" fill="#DC2626"/>
  <polygon points="393,286 407,286 400,296" fill="#DC2626"/>

  <!-- c1 Rect 1: left=0.0750 top=0.1923 width=0.2250 height=0.1346 (60,100,180,70) -->
  <rect x="60" y="100" width="180" height="70" rx="12" fill="#FEE2E2" stroke="#DC2626" stroke-width="2.5"/>
  <text x="150" y="131" text-anchor="middle" font-family="system-ui, sans-serif" font-size="17" font-weight="700" fill="#7F1D1D">SA Node</text>
  <text x="150" y="153" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" fill="#991B1B">60–100 bpm (Pacemaker)</text>

  <!-- c1 Rect 2: left=0.3875 top=0.1923 width=0.2250 height=0.1346 (310,100,180,70) -->
  <rect x="310" y="100" width="180" height="70" rx="12" fill="#FFEDD5" stroke="#EA580C" stroke-width="2.5"/>
  <text x="400" y="131" text-anchor="middle" font-family="system-ui, sans-serif" font-size="17" font-weight="700" fill="#7C2D12">AV Node</text>
  <text x="400" y="153" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" fill="#9A3412">40–60 bpm (PR delay)</text>

  <!-- Side reference label -->
  <rect x="560" y="106" width="176" height="58" rx="10" fill="#F5F5F4" stroke="#A8A29E" stroke-width="1.5"/>
  <text x="648" y="132" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" font-weight="600" fill="#44403C">Bundle of His</text>
  <text x="648" y="150" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" fill="#78716C">Passes fibrous skeleton</text>

  <!-- c2 Ellipse 1: left=0.3500 top=0.5577 rx=0.1500 ry=0.0962 (bbox 280,290,240,100) -->
  <ellipse cx="400" cy="340" rx="120" ry="50" fill="#FEF9C3" stroke="#CA8A04" stroke-width="2.5"/>
  <text x="400" y="335" text-anchor="middle" font-family="system-ui, sans-serif" font-size="17" font-weight="700" fill="#713F12">Purkinje Fibers</text>
  <text x="400" y="357" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" fill="#854D0E">Rapid ventricular spread</text>

  <text x="400" y="454" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="#78716C">Synthetic preview diagram · editable in AnkiIoEditor</text>
</svg>`;

export function createPreviewMediaMap(): Map<string, Blob> {
  return new Map<string, Blob>([
    [PREVIEW_CLOSET_IMAGE, new Blob([PREVIEW_CLOSET_SVG], { type: 'image/svg+xml' })],
    [PREVIEW_NATIVE_IO_IMAGE, new Blob([PREVIEW_NATIVE_IO_SVG], { type: 'image/svg+xml' })],
  ]);
}

export function createPreviewListing(nowIso = new Date().toISOString()): BridgeDecks {
  return {
    profileId: PREVIEW_PROFILE_ID,
    profileName: PREVIEW_PROFILE_NAME,
    collectionId: PREVIEW_COLLECTION_ID,
    syncWriteEnabled: true,
    summary: {
      activeCards: 502,
      suspendedCards: 35057,
      totalCards: 35559,
    },
    drivePoller: {
      enabled: true,
      running: true,
      intervalSeconds: 120,
      lastIngestAt: nowIso,
      lastSuccessAt: nowIso,
      lastError: null,
      archivedBatches: 2,
      heldBatches: 0,
    },
    decks: [
      { id: 101, name: 'AnKing Step Deck', activeCount: 102, suspendedCount: 35057, totalCount: 35159 },
      { id: 102, name: 'AnKing BLS/ACLS Deck', activeCount: 392, suspendedCount: 0, totalCount: 392 },
      { id: 103, name: 'Game English', activeCount: 8, suspendedCount: 0, totalCount: 8 },
    ],
  };
}

function buildModels(): PcModel[] {
  return [
    {
      name: 'AnKingOverhaul',
      id: 700001,
      fields: [
        'Text', 'Extra', 'One by one', 'First Aid', 'Boards and Beyond',
        'Pathoma', 'Sketchy', 'Lecture Notes', 'Missed Questions', 'Nephron Atlas',
      ],
      templates: {
        Cloze: { Front: '{{cloze:Text}}', Back: '{{cloze:Text}}<br>{{Extra}}' },
      },
      css: '.cloze{font-weight:700;color:#2563eb}.nightMode .cloze{color:#93c5fd}.extra{margin-top:12px;font-size:15px}',
    },
    {
      name: 'IO-one by one (AnKing Step Deck / AnKingMed)',
      id: 700002,
      fields: ['Image', 'Header', 'Extra', 'Personal Notes', 'Missed Questions', 'I0', 'ankihub_id'],
      templates: {
        Card: { Front: '{{Image}}', Back: '{{Extra}}' },
      },
      css: '.ht-io-header{font-weight:700;font-size:17px}',
    },
    {
      name: 'Image Occlusion',
      id: 700003,
      fields: ['Occlusion', 'Image', 'Header', 'Back Extra', 'Comments'],
      templates: {
        'Image Occlusion': { Front: '{{cloze:Occlusion}}', Back: '{{Back Extra}}' },
      },
      css: '.ht-io-header{font-weight:700;font-size:17px}.extra{margin-top:8px;font-size:15px}',
    },
    {
      name: 'AI-MCQ',
      id: 700004,
      fields: ['Question', 'Options', 'Answer', 'Explanation', 'Extra'],
      templates: {
        MCQ: { Front: '{{Question}}', Back: '{{Explanation}}' },
      },
      css: '.ai-prompt{font-size:18px;line-height:1.5}.ai-explanation{margin-top:8px;font-size:15px}',
    },
    {
      name: 'AI-Match',
      id: 700005,
      fields: ['Prompt', 'Pairs', 'Explanation', 'Extra'],
      templates: {
        Match: { Front: '{{Prompt}}', Back: '{{Explanation}}' },
      },
      css: '.ai-prompt{font-size:18px;line-height:1.5}.ai-explanation{margin-top:8px;font-size:15px}',
    },
    {
      name: 'Basic (type in the answer)',
      id: 700006,
      fields: ['Front', 'Back'],
      templates: {
        'Card 1': { Front: '{{Front}}{{type:Back}}', Back: '{{FrontSide}}<hr id=answer>{{Back}}' },
      },
      css: '.card{font-size:19px}',
    },
    {
      name: 'Basic',
      id: 700007,
      fields: ['Front', 'Back'],
      templates: {
        'Card 1': { Front: '{{Front}}', Back: '{{FrontSide}}<hr id=answer>{{Back}}' },
      },
      css: '.card{font-size:18px}',
    },
    {
      name: 'Cloze',
      id: 700008,
      fields: ['Text', 'Back Extra'],
      templates: {
        Cloze: { Front: '{{cloze:Text}}', Back: '{{cloze:Text}}<br>{{Back Extra}}' },
      },
      css: '.cloze{font-weight:700;color:#2563eb}.nightMode .cloze{color:#93c5fd}',
    },
  ];
}

function buildDecks(): PcDeck[] {
  return [
    { id: 101, name: 'AnKing Step Deck', config: { maxTaken: 60 }, stats: {} },
    { id: 102, name: 'AnKing BLS/ACLS Deck', config: { maxTaken: 60 }, stats: {} },
    { id: 103, name: 'Game English', config: { maxTaken: 60 }, stats: {} },
  ];
}

function buildNotes(): PcNote[] {
  return [
    {
      noteId: 800001,
      modelName: 'AnKingOverhaul',
      tags: ['demo', 'renal', 'pharmacology'],
      mod: 1700000001,
      fields: {
        Text: {
          value: 'Loop diuretics inhibit the {{c1::NKCC2}} cotransporter in the {{c1::thick ascending limb}}, increasing excretion of {{c1::Na⁺, K⁺, Cl⁻, and Ca²⁺}}.',
          order: 0,
        },
        Extra: {
          value: 'Furosemide and torsemide are sulfonamide loops; ethacrynic acid is used in severe sulfa allergy.',
          order: 1,
        },
        'One by one': { value: 'y', order: 2 },
        'First Aid': { value: 'Renal Pharmacology — Loop Diuretics (inhibits cotransport, abolishes lumen-positive potential).', order: 3 },
        'Boards and Beyond': { value: 'Diuretics lecture: compare loop vs thiazide effects on urine calcium.', order: 4 },
        Pathoma: { value: 'Edematous states (CHF, cirrhosis, nephrotic syndrome) respond to loop diuretics.', order: 5 },
        Sketchy: { value: 'OH-DANG: Ototoxicity, Hypokalemia, Dehydration, Allergy (sulfa), Nephritis (interstitial), Gout.', order: 6 },
        'Lecture Notes': { value: 'Check serum potassium and creatinine 1–2 weeks after starting therapy.', order: 7 },
        'Missed Questions': { value: 'Remember: loops lose calcium, whereas thiazides spare calcium.', order: 8 },
        'Nephron Atlas': {
          value: '<img src="' + PREVIEW_CLOSET_IMAGE + '" alt="Synthetic nephron diagram">',
          order: 9,
        },
      },
    },
    {
      noteId: 800002,
      modelName: 'IO-one by one (AnKing Step Deck / AnKingMed)',
      tags: ['demo', 'renal', 'io-closet'],
      mod: 1700000002,
      fields: {
        Image: { value: `<img src="${PREVIEW_CLOSET_IMAGE}">`, order: 0 },
        Header: { value: 'Renal Tubular Segments — Identify each transporter site', order: 1 },
        Extra: { value: 'Sequential review reveals each nephron segment one mask at a time.', order: 2 },
        'Personal Notes': { value: 'Focus on NKCC2 (TAL) vs NCC (Early DCT) drug targets.', order: 3 },
        'Missed Questions': { value: 'SGLT2 inhibitors act exclusively in the proximal convoluted tubule.', order: 4 },
        I0: {
          value: '[[rect0::56,120,170,74]] [[rect1::260,120,170,74]] [[rect2::464,120,170,74]] [[rect3::156,304,210,78]] [[rect4::420,304,220,78]]',
          order: 5,
        },
        ankihub_id: { value: 'demo-closet-001', order: 6 },
      },
    },
    {
      noteId: 800003,
      modelName: 'Image Occlusion',
      tags: ['demo', 'cardiology', 'native-io'],
      mod: 1700000003,
      fields: {
        Occlusion: {
          value:
            '{{c1::image-occlusion:rect:left=0.0750:top=0.1923:width=0.2250:height=0.1346:oi=1}}<br>' +
            '{{c1::image-occlusion:rect:left=0.3875:top=0.1923:width=0.2250:height=0.1346:oi=1}}<br>' +
            '{{c2::image-occlusion:ellipse:left=0.3500:top=0.5577:rx=0.1500:ry=0.0962:oi=1}}',
          order: 0,
        },
        Image: { value: `<img src="${PREVIEW_NATIVE_IO_IMAGE}">`, order: 1 },
        Header: { value: 'Cardiac Conduction System (Editable Native IO Demo)', order: 2 },
        'Back Extra': { value: 'SA node sets intrinsic rate (60–100 bpm); AV node delays conduction before His-Purkinje depolarization.', order: 3 },
        Comments: { value: 'Tap "تعديل البطاقة محلياً" after revealing to test AnkiIoEditor.', order: 4 },
      },
    },
    {
      noteId: 800004,
      modelName: 'AI-MCQ',
      tags: ['demo', 'acls', 'mcq'],
      mod: 1700000004,
      fields: {
        Question: {
          value: 'A 68-year-old patient presents with dizziness, BP 82/54 mmHg, and HR 38 bpm (sinus bradycardia). What is the first-line pharmacologic intervention?',
          order: 0,
        },
        Options: {
          value: JSON.stringify([
            'Amiodarone 150 mg IV bolus',
            'Atropine 1 mg IV',
            'Adenosine 6 mg rapid IV push',
            'Metoprolol 5 mg IV',
          ]),
          order: 1,
        },
        Answer: { value: '1', order: 2 },
        Explanation: {
          value: 'Symptomatic bradycardia is treated first with Atropine 1 mg IV (may repeat every 3–5 min up to 3 mg). If ineffective, prepare transcutaneous pacing or dopamine/epinephrine infusion.',
          order: 3,
        },
        Extra: { value: 'ACLS Bradycardia Algorithm — Demo MCQ card', order: 4 },
      },
    },
    {
      noteId: 800005,
      modelName: 'AI-Match',
      tags: ['demo', 'pharmacology', 'match'],
      mod: 1700000005,
      fields: {
        Prompt: { value: 'Match each diuretic class with its primary tubular target:', order: 0 },
        Pairs: {
          value: JSON.stringify([
            ['Acetazolamide', 'Carbonic anhydrase (PCT)'],
            ['Furosemide', 'NKCC2 (TAL)'],
            ['Hydrochlorothiazide', 'NCC (Early DCT)'],
            ['Amiloride', 'ENaC (Collecting Duct)'],
          ]),
          order: 1,
        },
        Explanation: { value: 'Each diuretic class targets a distinct transporter progressing distally along the nephron.', order: 2 },
        Extra: { value: 'Synthetic matching demo card', order: 3 },
      },
    },
    {
      noteId: 800006,
      modelName: 'Basic (type in the answer)',
      tags: ['demo', 'english', 'typed'],
      mod: 1700000006,
      fields: {
        Front: { value: 'Ephemeral — type a concise one-word synonym', order: 0 },
        Back: { value: 'transient', order: 1 },
      },
    },
  ];
}

function buildCards(nowIso: string): PcCard[] {
  return [
    {
      cardId: 900001,
      note: 800001,
      deckName: 'AnKing Step Deck',
      modelName: 'AnKingOverhaul',
      ord: 0,
      mod: 1700000011,
      queue: 0,
      due: 0,
      lapses: 1,
      interval: 0,
      lastReview: null,
      dueOffset: 0,
      observedAt: nowIso,
      question: '<div id="text">Loop diuretics inhibit the <span class="cloze">[…]</span> cotransporter in the <span class="cloze">[…]</span>, increasing excretion of <span class="cloze">[…]</span>.</div>',
      answer: '<div id="text">Loop diuretics inhibit the <span class="cloze">NKCC2</span> cotransporter in the <span class="cloze">thick ascending limb</span>, increasing excretion of <span class="cloze">Na⁺, K⁺, Cl⁻, and Ca²⁺</span>.</div>',
    },
    {
      cardId: 900002,
      note: 800002,
      deckName: 'AnKing Step Deck',
      modelName: 'IO-one by one (AnKing Step Deck / AnKingMed)',
      ord: 0,
      mod: 1700000012,
      queue: 0,
      due: 0,
      lapses: 0,
      interval: 0,
      lastReview: null,
      dueOffset: 0,
      observedAt: nowIso,
      question: '',
      answer: '',
    },
    {
      cardId: 900003,
      note: 800003,
      deckName: 'AnKing Step Deck',
      modelName: 'Image Occlusion',
      ord: 0,
      mod: 1700000013,
      queue: 0,
      due: 0,
      lapses: 0,
      interval: 0,
      lastReview: null,
      dueOffset: 0,
      observedAt: nowIso,
      question: '',
      answer: '',
    },
    {
      cardId: 900004,
      note: 800004,
      deckName: 'AnKing BLS/ACLS Deck',
      modelName: 'AI-MCQ',
      ord: 0,
      mod: 1700000014,
      queue: 0,
      due: 0,
      lapses: 0,
      interval: 0,
      lastReview: null,
      dueOffset: 0,
      observedAt: nowIso,
      question: 'Symptomatic bradycardia vignette',
      answer: 'Atropine 1 mg IV',
    },
    {
      cardId: 900005,
      note: 800005,
      deckName: 'AnKing Step Deck',
      modelName: 'AI-Match',
      ord: 0,
      mod: 1700000015,
      queue: 0,
      due: 0,
      lapses: 0,
      interval: 0,
      lastReview: null,
      dueOffset: 0,
      observedAt: nowIso,
      question: 'Match diuretic classes with primary tubular targets',
      answer: '4 pairs',
    },
    {
      cardId: 900006,
      note: 800006,
      deckName: 'Game English',
      modelName: 'Basic (type in the answer)',
      ord: 0,
      mod: 1700000016,
      queue: 0,
      due: 0,
      lapses: 0,
      interval: 0,
      lastReview: null,
      dueOffset: 0,
      observedAt: nowIso,
      question: 'Ephemeral — type a concise one-word synonym',
      answer: 'transient',
    },
  ];
}

function previewUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') crypto.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createPreviewConflict(notes?: Map<number, PcNote>): QueuedEvent {
  const targetNote = notes?.get(800001) ?? buildNotes()[0];
  const baseExtra = 'Furosemide and torsemide are sulfonamide loops.';
  const pcExtra = 'Furosemide and torsemide are sulfonamide loops; monitor magnesium and potassium.';
  const offlineExtra = 'Furosemide and torsemide are sulfonamide loops; ethacrynic acid is safe in severe sulfa allergy.';
  const baseNotes = 'Check serum potassium 1–2 weeks after starting therapy.';
  const pcNotes = 'Check BMP (K+, Mg2+, Cr) 7–14 days after dose titration.';
  const offlineNotes = 'Also monitor orthostatic vitals and daily weights in heart failure.';

  return {
    event: {
      id: `preview-conflict-${previewUuid()}`,
      kind: 'note-edit',
      profileId: PREVIEW_PROFILE_ID,
      collectionId: PREVIEW_COLLECTION_ID,
      createdAt: new Date().toISOString(),
      noteId: targetNote.noteId,
      baseRevision: { note: targetNote.mod },
      fields: {
        Extra: offlineExtra,
        'Lecture Notes': offlineNotes,
      },
      baseFields: {
        Extra: baseExtra,
        'Lecture Notes': baseNotes,
      },
      media_refs: [],
    },
    status: 'conflict',
    conflict: {
      reason: 'overlapping_fields',
      details: {
        note: {
          ...targetNote,
          fields: {
            ...targetNote.fields,
            Extra: { ...targetNote.fields.Extra, value: pcExtra },
            'Lecture Notes': { ...targetNote.fields['Lecture Notes'], value: pcNotes },
          },
        },
        fields: {
          Extra: { base: baseExtra, pc: pcExtra, offline: offlineExtra },
          'Lecture Notes': { base: baseNotes, pc: pcNotes, offline: offlineNotes },
        },
      },
    },
  };
}

export interface PreviewState {
  config: AnkiBridgeConfig;
  profiles: CollectionMeta[];
  profile: LocalAnkiProfile;
  listing: BridgeDecks;
  queue: QueuedEvent[];
  media: Map<string, Blob>;
}

export function createPreviewState(now = new Date()): PreviewState {
  const nowIso = now.toISOString();
  const models = buildModels();
  const decks = buildDecks();
  const notesList = buildNotes();
  const notes = new Map(notesList.map(note => [note.noteId, note]));
  const cards = buildCards(nowIso);

  const meta: CollectionMeta = {
    profileId: PREVIEW_PROFILE_ID,
    collectionId: PREVIEW_COLLECTION_ID,
    profileName: PREVIEW_PROFILE_NAME,
    snapshotId: 'preview-snapshot',
    capturedAt: nowIso,
    lastSyncTimestamp: nowIso,
    cursor: 'preview-cursor',
    deltaCursor: 1,
    reviewedToday: 18,
    selection: { deck: '', subdecks: true, horizon: 'whole' },
    scheduler: { today: 1000, nextRollover: new Date(now.getTime() + 12 * 3_600_000).toISOString() },
  };

  const daily = new Map<string, number>();
  for (let offset = 0; offset < 5; offset++) {
    const day = new Date(now);
    day.setDate(day.getDate() - offset);
    daily.set(toLocalDateKey(day), 18 + offset * 4);
  }

  const profile: LocalAnkiProfile = {
    meta,
    settings: { deck: '', subdecks: true, horizon: 'whole' },
    cards,
    notes,
    decks,
    models: new Map(models.map(model => [model.name, model])),
    preferences: new Map(),
    specialties: new Map([
      ['AnKing Step Deck', 'Medicine'],
      ['AnKing BLS/ACLS Deck', 'Emergency Medicine'],
      ['Game English', 'Language'],
    ]),
    progress: new Map(),
    edits: new Map(),
    daily,
  };

  return {
    config: { ...DEFAULT_ANKI_CONFIG, dailyCardGoal: 100 },
    profiles: [meta],
    profile,
    listing: createPreviewListing(nowIso),
    queue: [createPreviewConflict(notes)],
    media: createPreviewMediaMap(),
  };
}
