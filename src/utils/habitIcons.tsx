import {
  AlarmClock,
  Apple,
  Ban,
  BedDouble,
  Bike,
  BookOpen,
  Brain,
  Briefcase,
  CalendarRange,
  Camera,
  CandyOff,
  CigaretteOff,
  Clock,
  Code2,
  Coffee,
  Compass,
  CupSoda,
  Droplets,
  Dumbbell,
  Flame,
  Footprints,
  GraduationCap,
  Headphones,
  HeartPulse,
  Home,
  Languages,
  Laptop,
  Leaf,
  LucideIcon,
  Moon,
  Music,
  Palette,
  PenTool,
  PhoneOff,
  PiggyBank,
  Repeat,
  Rocket,
  ShieldCheck,
  Sparkles,
  Sun,
  Target,
  Trophy,
  Tv,
  Utensils,
  Wallet,
} from 'lucide-react';

export type IconCategory = 'all' | 'fitness' | 'quit' | 'learning' | 'lifestyle';

export interface HabitIconOption {
  id: string;
  labelAr: string;
  category: Exclude<IconCategory, 'all'>;
  Icon: LucideIcon;
}

export const HABIT_ICON_CATEGORIES: { id: IconCategory; labelAr: string }[] = [
  { id: 'all', labelAr: 'الكل' },
  { id: 'fitness', labelAr: 'رياضة وصحة' },
  { id: 'quit', labelAr: 'قطع عادات' },
  { id: 'learning', labelAr: 'تعلم وعمل' },
  { id: 'lifestyle', labelAr: 'حياة وروتين' },
];

export const HABIT_ICON_OPTIONS: HabitIconOption[] = [
  // Fitness & Health
  { id: 'dumbbell', labelAr: 'نادي وحديد', category: 'fitness', Icon: Dumbbell },
  { id: 'footprints', labelAr: 'مشي وجري', category: 'fitness', Icon: Footprints },
  { id: 'bike', labelAr: 'دراجة', category: 'fitness', Icon: Bike },
  { id: 'flame', labelAr: 'نشاط وحرق', category: 'fitness', Icon: Flame },
  { id: 'heart-pulse', labelAr: 'صحة ونبض', category: 'fitness', Icon: HeartPulse },
  { id: 'droplets', labelAr: 'شرب ماء', category: 'fitness', Icon: Droplets },
  { id: 'apple', labelAr: 'أكل صحي', category: 'fitness', Icon: Apple },
  { id: 'utensils', labelAr: 'وجبات منزلية', category: 'fitness', Icon: Utensils },
  { id: 'bed-double', labelAr: 'نوم مبكر', category: 'fitness', Icon: BedDouble },
  { id: 'brain', labelAr: 'تأمل وتركيز', category: 'fitness', Icon: Brain },

  // Quit / Abstain Habits
  { id: 'shield-check', labelAr: 'امتناع وحماية', category: 'quit', Icon: ShieldCheck },
  { id: 'ban', labelAr: 'قطع ومنع', category: 'quit', Icon: Ban },
  { id: 'candy-off', labelAr: 'قطع السكر', category: 'quit', Icon: CandyOff },
  { id: 'cigarette-off', labelAr: 'ترك التدخين', category: 'quit', Icon: CigaretteOff },
  { id: 'smartphone-off', labelAr: 'تقليل الجوال', category: 'quit', Icon: PhoneOff },
  { id: 'coffee', labelAr: 'تقليل الكافيين', category: 'quit', Icon: Coffee },
  { id: 'cup-soda', labelAr: 'قطع الغازيات', category: 'quit', Icon: CupSoda },
  { id: 'tv', labelAr: 'تقليل الشاشات', category: 'quit', Icon: Tv },

  // Learning & Work
  { id: 'book-open', labelAr: 'قراءة وكتب', category: 'learning', Icon: BookOpen },
  { id: 'graduation-cap', labelAr: 'مذاكرة وتعلم', category: 'learning', Icon: GraduationCap },
  { id: 'languages', labelAr: 'لغات ومحادثة', category: 'learning', Icon: Languages },
  { id: 'code', labelAr: 'برمجة وتقنية', category: 'learning', Icon: Code2 },
  { id: 'laptop', labelAr: 'عمل عميق', category: 'learning', Icon: Laptop },
  { id: 'rocket', labelAr: 'مشروع وإطلاق', category: 'learning', Icon: Rocket },
  { id: 'pen-tool', labelAr: 'كتابة وتصميم', category: 'learning', Icon: PenTool },
  { id: 'headphones', labelAr: 'بودكاست واستماع', category: 'learning', Icon: Headphones },
  { id: 'briefcase', labelAr: 'مهام مهنية', category: 'learning', Icon: Briefcase },
  { id: 'target', labelAr: 'هدف محدد', category: 'learning', Icon: Target },

  // Lifestyle, Routine & Finance
  { id: 'sun', labelAr: 'روتين صباحي', category: 'lifestyle', Icon: Sun },
  { id: 'moon', labelAr: 'روتين مسائي', category: 'lifestyle', Icon: Moon },
  { id: 'alarm-clock', labelAr: 'استيقاظ مبكر', category: 'lifestyle', Icon: AlarmClock },
  { id: 'clock', labelAr: 'تنظيم الوقت', category: 'lifestyle', Icon: Clock },
  { id: 'calendar-range', labelAr: 'خطة زمنية', category: 'lifestyle', Icon: CalendarRange },
  { id: 'repeat', labelAr: 'تكرار مرن', category: 'lifestyle', Icon: Repeat },
  { id: 'wallet', labelAr: 'إدارة مالية', category: 'lifestyle', Icon: Wallet },
  { id: 'piggy-bank', labelAr: 'ادخار وتوفير', category: 'lifestyle', Icon: PiggyBank },
  { id: 'home', labelAr: 'ترتيب المنزل', category: 'lifestyle', Icon: Home },
  { id: 'leaf', labelAr: 'هدوء وطبيعة', category: 'lifestyle', Icon: Leaf },
  { id: 'palette', labelAr: 'فن وإبداع', category: 'lifestyle', Icon: Palette },
  { id: 'camera', labelAr: 'تصوير وتوثيق', category: 'lifestyle', Icon: Camera },
  { id: 'music', labelAr: 'موسيقى', category: 'lifestyle', Icon: Music },
  { id: 'compass', labelAr: 'تطوير ذاتي', category: 'lifestyle', Icon: Compass },
  { id: 'sparkles', labelAr: 'عناية شخصية', category: 'lifestyle', Icon: Sparkles },
  { id: 'trophy', labelAr: 'تحدي وإنجاز', category: 'lifestyle', Icon: Trophy },
];

const ICON_MAP: Record<string, LucideIcon> = Object.fromEntries(
  HABIT_ICON_OPTIONS.map((opt) => [opt.id, opt.Icon])
);

export function resolveHabitIcon(iconId?: string, habitType?: 'build' | 'quit'): LucideIcon {
  if (iconId && ICON_MAP[iconId]) {
    return ICON_MAP[iconId];
  }
  return habitType === 'quit' ? ShieldCheck : Target;
}
