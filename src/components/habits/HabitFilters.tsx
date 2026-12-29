import { useCallback, useId, useRef, useState, type RefObject } from 'react';
import { Archive, ArrowDownUp, CalendarDays, ChevronLeft, ChevronRight, ListFilter, Search, X } from 'lucide-react';
import { formatArabicWeekRange } from '../../utils/habitEngine';
import type { HabitFilter, HabitSort } from '../../utils/habitPresentation';
import { FloatingPopover } from '../ui/FloatingPopover';
import { IconButton } from '../ui/IconButton';

const FILTERS: { value: HabitFilter; label: string }[] = [
  { value: 'all', label: 'كل الأنواع' }, { value: 'scheduled', label: 'في الجدول' },
  { value: 'build', label: 'بناء عادة' }, { value: 'quit', label: 'قطع عادة' },
];
const SORTS: { value: HabitSort; label: string }[] = [
  { value: 'priority', label: 'الأولوية' }, { value: 'rate', label: 'الأعلى التزاماً' },
  { value: 'freq', label: 'الأكثر تكراراً' },
];

interface HabitFiltersProps {
  weekStart: string; isCurrent: boolean; percentage: number | null;
  completed: number; scheduled: number;
  pending: boolean; pendingCount: number; dayLabel: string; search: string;
  filter: HabitFilter; sort: HabitSort; archiveCount: number;
  onWeek: (direction: number) => void; onToday: () => void;
  onPending: (pending: boolean) => void; onSearch: (query: string) => void;
  onFilter: (filter: HabitFilter) => void; onSort: (sort: HabitSort) => void; onArchive: () => void;
  stuck?: boolean; subbarRef?: RefObject<HTMLDivElement | null>;
}

export function HabitFilters(props: HabitFiltersProps) {
  const [popup, setPopup] = useState<'filter' | 'sort' | null>(null);
  const close = useCallback(() => setPopup(null), []);
  const filterAnchor = useRef<HTMLButtonElement>(null);
  const sortAnchor = useRef<HTMLButtonElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const popupId = useId();
  return (
    <div ref={props.subbarRef} className="eq-h-subbar" data-stuck={props.stuck ? 'true' : undefined}>
      <div className="eq-h-week-nav" aria-label="التنقل بين الأسابيع">
        <IconButton label="الأسبوع السابق" onClick={() => props.onWeek(-1)}><ChevronRight size={16} /></IconButton>
        <button type="button" className="eq-h-week-label" onClick={props.onToday}
          aria-label={'العودة إلى اليوم، ' + formatArabicWeekRange(props.weekStart)}>
          {formatArabicWeekRange(props.weekStart)}
        </button>
        <IconButton label="الأسبوع التالي" onClick={() => props.onWeek(1)}><ChevronLeft size={16} /></IconButton>
      </div>
      {!props.isCurrent && <button type="button" className="eq-h-date-pill" onClick={props.onToday} aria-label="العودة إلى اليوم">
        <CalendarDays size={15} aria-hidden="true" />اليوم
      </button>}
      <span className="eq-h-week-chip" data-testid="habit-week-adherence">
        <bdi dir="ltr" className="eq-ltr-iso eq-tabular eq-h-week-pct">{props.percentage === null ? '—' : props.percentage + '%'}</bdi>
        <span className="eq-h-week-sep" aria-hidden="true">·</span>
        <span className="eq-h-week-ratio">
          <bdi className="eq-h-week-completed eq-tabular" dir="ltr">{props.completed}</bdi> من <bdi className="eq-tabular" dir="ltr">{props.scheduled}</bdi> هذا الأسبوع
        </span>
      </span>
      <div className="eq-h-filter-tools">
        <div className="eq-h-search">
          <Search size={15} aria-hidden="true" />
          <input ref={searchBox} type="search" aria-label="بحث في العادات" placeholder="بحث في العادات"
            value={props.search} onChange={event => props.onSearch(event.target.value)} />
          {props.search && <button type="button" aria-label="مسح البحث" onClick={() => {
            props.onSearch('');
            searchBox.current?.focus();
          }}><X size={15} aria-hidden="true" /></button>}
        </div>
        <div className="eq-h-quick" role="group" aria-label="تصفية سريعة">
          <button type="button" aria-pressed={!props.pending} onClick={() => props.onPending(false)}>الكل</button>
          <button type="button" aria-pressed={props.pending} onClick={() => props.onPending(true)}>
            متبقية {props.dayLabel} <bdi className="eq-tabular">{props.pendingCount}</bdi>
          </button>
        </div>
        <button type="button" className="eq-ibtn" ref={filterAnchor} aria-label="تصفية العادات" aria-expanded={popup === 'filter'}
          aria-pressed={props.filter !== 'all'} aria-haspopup="dialog" aria-controls={popup === 'filter' ? popupId : undefined}
          onClick={() => setPopup(popup === 'filter' ? null : 'filter')}><ListFilter size={17} aria-hidden="true" /></button>
        <button type="button" className="eq-ibtn" ref={sortAnchor} aria-label="ترتيب العادات" aria-expanded={popup === 'sort'}
          aria-haspopup="dialog" aria-controls={popup === 'sort' ? popupId : undefined}
          onClick={() => setPopup(popup === 'sort' ? null : 'sort')}><ArrowDownUp size={16} aria-hidden="true" /></button>
        <IconButton label={'الأرشيف (' + props.archiveCount + ')'} onClick={props.onArchive}><Archive size={16} /></IconButton>
      </div>
      <FloatingPopover id={popupId} open={popup !== null} anchor={popup === 'filter' ? filterAnchor : sortAnchor}
        label={popup === 'filter' ? 'تصفية العادات' : 'ترتيب العادات'} onDismiss={close}>
        <div className="eq-h-options">
          {popup === 'filter' ? FILTERS.map(({ value, label }) => (
            <button type="button" key={value} aria-pressed={props.filter === value} onClick={() => {
              props.onFilter(value); close(); filterAnchor.current?.focus();
            }}>{value === 'scheduled' ? 'مجدولة ' + props.dayLabel : label}</button>
          )) : SORTS.map(({ value, label }) => (
            <button type="button" key={value} aria-pressed={props.sort === value} onClick={() => {
              props.onSort(value); close(); sortAnchor.current?.focus();
            }}>{label}</button>
          ))}
        </div>
      </FloatingPopover>
    </div>
  );
}
