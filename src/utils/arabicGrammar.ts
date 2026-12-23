/**
 * Authentic Arabic grammatical counting & pluralization helpers (العدد والمعدود).
 * Handles 0, 1 (singular), 2 (dual), 3..10 (plural), 11..99 (accusative singular), and 100+ (genitive singular).
 */

export interface ArabicPluralForms {
  zero: string;
  one: string;
  two: string;
  few: string; // 3..10 (e.g., "إنجازات مسجلة")
  many: string; // 11..99 (e.g., "إنجازاً مسجلاً")
  other: string; // 100, 200, ... (e.g., "إنجاز مسجل")
}

export function formatArabicCount(count: number, forms: ArabicPluralForms): string {
  const n = Math.max(0, Math.floor(count));
  if (n === 0) return forms.zero;
  if (n === 1) return forms.one;
  if (n === 2) return forms.two;

  const mod100 = n % 100;
  if (mod100 >= 3 && mod100 <= 10) {
    return `${n} ${forms.few}`;
  }
  if (mod100 >= 11 && mod100 <= 99) {
    return `${n} ${forms.many}`;
  }
  return `${n} ${forms.other}`;
}

export function formatLoggedAchievements(count: number): string {
  return formatArabicCount(count, {
    zero: 'لا توجد إنجازات مسجلة',
    one: 'إنجاز واحد مسجل',
    two: 'إنجازان مسجلان',
    few: 'إنجازات مسجلة',
    many: 'إنجازاً مسجلاً',
    other: 'إنجاز مسجل',
  });
}

export function formatDaysCount(count: number): string {
  return formatArabicCount(count, {
    zero: '0 أيام',
    one: 'يوم واحد',
    two: 'يومان',
    few: 'أيام',
    many: 'يوماً',
    other: 'يوم',
  });
}

export function formatRemainingDays(count: number): string {
  const n = Math.max(0, Math.floor(count));
  if (n === 0) return 'انتهت اليوم';
  if (n === 1) return 'متبقي يوم واحد';
  if (n === 2) return 'متبقي يومان';
  return `متبقي ${formatDaysCount(n)}`;
}

export function formatStartsInDays(count: number): string {
  const n = Math.max(0, Math.floor(count));
  if (n <= 0) return 'تبدأ اليوم';
  if (n === 1) return 'تبدأ غداً';
  if (n === 2) return 'تبدأ بعد يومين';
  return `تبدأ بعد ${formatDaysCount(n)}`;
}

export function formatConsecutiveDays(count: number): string {
  return formatArabicCount(count, {
    zero: '0 أيام',
    one: 'يوم واحد متتالي',
    two: 'يومان متتاليان',
    few: 'أيام متتالية',
    many: 'يوماً متتالياً',
    other: 'يوم متتالي',
  });
}

export function formatHabitsCount(count: number): string {
  return formatArabicCount(count, {
    zero: '0 عادات',
    one: 'عادة واحدة',
    two: 'عادتان',
    few: 'عادات',
    many: 'عادة',
    other: 'عادة',
  });
}

export function formatLocalHabitsCount(count: number): string {
  return formatArabicCount(count, {
    zero: 'لا توجد عادات محلية',
    one: 'عادة واحدة محلية',
    two: 'عادتان محليتان',
    few: 'عادات محلية',
    many: 'عادة محلية',
    other: 'عادة محلية',
  });
}

export function formatWeeklyDaysPhrase(count: number): string {
  return formatArabicCount(count, {
    zero: '0 أيام بالأسبوع',
    one: 'يوم واحد بالأسبوع',
    two: 'يومان بالأسبوع',
    few: 'أيام بالأسبوع',
    many: 'يوماً بالأسبوع',
    other: 'يوم بالأسبوع',
  });
}

export function formatEveryNDays(interval: number): string {
  const n = Math.max(2, Math.floor(interval));
  if (n === 2) return 'كل يومين';
  const mod100 = n % 100;
  if (mod100 >= 3 && mod100 <= 10) return `كل ${n} أيام`;
  return `كل ${n} يوماً`;
}

/**
 * Formats a completed/scheduled ratio with proper Arabic noun agreement for the total.
 * Example: (10, 13) -> "10 من 13 عادة منجزة."
 * Example: (3, 3) -> "3 من 3 عادات منجزة."
 * Example: (1, 1) -> "عادة واحدة منجزة من أصل 1."
 */
export function formatCompletedRatioSentence(completed: number, total: number): string {
  if (total <= 0) return 'لا توجد عادات مستحقة بعد.';
  if (total === 1) {
    return completed >= 1 ? 'أنجزت العادة المستحقة الوحيدة.' : '0 من عادة واحدة منجزة.';
  }
  if (total === 2) {
    return `${completed} من عادتين منجزتين.`;
  }
  const mod100 = total % 100;
  const noun = mod100 >= 3 && mod100 <= 10 ? 'عادات' : 'عادة';
  return `${completed} من ${total} ${noun} منجزة.`;
}

export function formatScheduledRatioPhrase(completed: number, total: number): string {
  if (total <= 0) return 'لا توجد عادات مجدولة لهذا اليوم';
  if (total === 1) {
    return completed >= 1 ? 'أنجزت العادة المجدولة لهذا اليوم' : '0 من عادة واحدة مجدولة';
  }
  if (total === 2) {
    return `أنجزت ${completed} من عادتين مجدولتين`;
  }
  const mod100 = total % 100;
  const noun = mod100 >= 3 && mod100 <= 10 ? 'عادات مجدولة' : 'عادة مجدولة';
  return `أنجزت ${completed} من ${total} ${noun}`;
}

export function formatReviewCount(count: number): string {
  return formatArabicCount(count, {
    zero: 'لم تُراجع بعد',
    one: 'مراجعة واحدة',
    two: 'مراجعتان',
    few: 'مراجعات',
    many: 'مراجعة',
    other: 'مراجعة',
  });
}
