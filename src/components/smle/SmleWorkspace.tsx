import { useEffect, useMemo, useRef, useState } from 'react';
import { LayoutGrid, List, Plus, Search, X } from 'lucide-react';
import type { LectureAnkiSummary } from '../../types/anki';
import type { LectureTopic, SmleSettings } from '../../types/smle';
import {
  aggregateSmleSpecialties, averageRetention, filterSmleQueue, getSmleStatusCounts, groupSmleQueue,
  selectSmleQueue, type SmleStatusFilter,
} from '../../utils/smlePresentation';
import { StatusBanner } from '../ui/StatusBanner';
import { LectureInspector } from './LectureInspector';
import { LectureRow } from './LectureRow';
import { SmleExamCountdown, SmleGoalPanel } from './SmleGoalPanel';
import { SpecialtyList } from './SpecialtyList';
import type { SmleNotesSource } from './smleNoteDrafts';

type SmleViewMode = 'list' | 'grid';
const SMLE_VIEW_MODE_KEY = 'iqa_smle_view_mode_v1';
const TABS = [
  { id: 'all', label: 'الكل' },
  { id: 'ready', label: 'جاهزة اليوم', tone: 'danger' },
  { id: 'new', label: 'جديدة', tone: 'info' },
  { id: 'solid', label: 'راسخة', tone: 'success' },
] as const;

export interface SmleWorkspaceProps {
  lectures: LectureTopic[];
  settings: SmleSettings;
  todayKey: string;
  retrievedToday: number;
  smleNotice: string | null;
  lectureAnkiMap: Record<string, LectureAnkiSummary>;
  notes?: SmleNotesSource;
  preferredLectureId?: string | null;
  editingLectureId?: string;
  showAddAction?: boolean;
  onOpenAnkiReview: () => void;
  onDismissNotice: () => void;
  onAdd: (tab: 'single' | 'bulk') => void;
  onEdit: (lecture: LectureTopic) => void;
  onRetrieve: (lecture: LectureTopic) => void;
  onSettings: () => void;
}

function readViewMode(): SmleViewMode {
  try { return localStorage.getItem(SMLE_VIEW_MODE_KEY) === 'grid' ? 'grid' : 'list'; }
  catch { return 'list'; }
}

export function SmleWorkspace({
  lectures, settings, todayKey, retrievedToday, smleNotice, lectureAnkiMap, notes,
  preferredLectureId, editingLectureId, showAddAction, onOpenAnkiReview, onDismissNotice,
  onAdd, onEdit, onRetrieve, onSettings,
}: SmleWorkspaceProps) {
  const [status, setStatus] = useState<SmleStatusFilter>('all');
  const [specialty, setSpecialty] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<SmleViewMode>(readViewMode);
  const [selection, setSelection] = useState<string | null>(() => preferredLectureId ?? null);
  const scrollArea = useRef<HTMLElement>(null);

  const { prioritized } = useMemo(() => selectSmleQueue(lectures, todayKey), [lectures, todayKey]);
  const counts = getSmleStatusCounts(prioritized);
  const specialties = aggregateSmleSpecialties(prioritized);
  const average = averageRetention(prioritized);
  const groups = groupSmleQueue(filterSmleQueue(prioritized, status, specialty, search));
  const selected = groups.flatMap(group => group.items).find(item => item.lecture.id === selection)
    ?? groups[0]?.items[0];
  const selectedId = selected?.lecture.id ?? null;

  useEffect(() => { setSelection(selectedId); }, [selectedId]);
  useEffect(() => { if (scrollArea.current) scrollArea.current.scrollTop = 0; }, [status, specialty, search, viewMode]);

  const changeView = (mode: SmleViewMode) => {
    setViewMode(mode);
    try { localStorage.setItem(SMLE_VIEW_MODE_KEY, mode); } catch { /* View still changes for this session. */ }
  };
  const resetFilters = () => { setStatus('all'); setSpecialty(null); setSearch(''); };

  return (
    <section dir="rtl" className="eq-smle-workspace" data-testid="smle-workspace">
      {smleNotice && <StatusBanner tone="success" testId="smle-goal-notice" className="eq-smle-banner"
        dismiss={{ label: 'إغلاق الإشعار', onClick: onDismissNotice }}>{smleNotice}</StatusBanner>}
      <div className="eq-smle-subbar">
        <div className="eq-smle-subgroup">
          <h1>مراجعة SMLE</h1>
          <span className="eq-smle-chip">متوسط الرسوخ <bdi>{average === null ? '—' : `${average}%`}</bdi></span>
        </div>
        <div className="eq-smle-subgroup eq-smle-search-group">
          <div className="eq-smle-search">
            <Search size={14} aria-hidden="true" />
            <input data-testid="smle-search-input" aria-label="البحث عن محاضرة أو تخصص" dir="auto"
              placeholder="ابحث عن محاضرة أو تخصص..." value={search} onChange={event => setSearch(event.target.value)} />
            {search && <button type="button" aria-label="مسح البحث" onClick={() => setSearch('')}><X size={14} /></button>}
          </div>
          <div className="eq-smle-switch" role="group" aria-label="طريقة العرض">
            <button type="button" aria-pressed={viewMode === 'list'} aria-label="قائمة" title="قائمة"
              data-testid="smle-view-list" onClick={() => changeView('list')}><List size={15} /></button>
            <button type="button" aria-pressed={viewMode === 'grid'} aria-label="شبكة" title="شبكة"
              data-testid="smle-view-grid" onClick={() => changeView('grid')}><LayoutGrid size={14} /></button>
          </div>
          {showAddAction && <button type="button" className="eq-smle-primary" data-testid="smle-add-lecture-btn"
            onClick={() => onAdd('single')}><Plus size={15} />إضافة محاضرة</button>}
        </div>
      </div>
      <div className="eq-smle-tabs-grid">
        <div className="eq-smle-tabs" role="group" aria-label="حالة المحاضرات">
          {TABS.map(tab => <button key={tab.id} type="button" data-testid={`smle-status-${tab.id}`}
            aria-pressed={status === tab.id} onClick={() => setStatus(tab.id)}>
            {'tone' in tab && <span className="eq-smle-dot" data-tone={tab.tone} aria-hidden="true" />}
            <span>{tab.label}</span><small>{counts[tab.id]}</small>
          </button>)}
        </div>
      </div>
      <div className="eq-smle-book" data-many={lectures.length > 8}>
        <aside className="eq-smle-rail" aria-label="هدف اليوم والتخصصات">
          <SmleGoalPanel done={retrievedToday} goal={settings.dailyLectureGoal} />
          <SpecialtyList specialties={specialties} selected={specialty} total={lectures.length} onSelect={setSpecialty} />
          <SmleExamCountdown todayKey={todayKey} examDate={settings.examDate} onOpen={onSettings} />
        </aside>
        <section ref={scrollArea} className="eq-smle-main" data-testid="smle-priority-queue"
          data-view-mode={viewMode} aria-label="المحاضرات">
          {groups.length === 0 && <div className="eq-smle-empty" data-testid="smle-empty-state">
            <strong>{lectures.length ? 'لا توجد محاضرات مطابقة.' : 'أضف أول محاضرة طبية'}</strong>
            <div>
              {lectures.length > 0 && <button type="button" className="eq-smle-chip" onClick={resetFilters}>إعادة ضبط الفلاتر</button>}
              <button type="button" className="eq-smle-primary" onClick={() => onAdd('single')}>إضافة محاضرة</button>
              <button type="button" className="eq-smle-chip" data-testid="smle-bulk-add-btn"
                onClick={() => onAdd('bulk')}>إضافة مجمّعة</button>
            </div>
          </div>}
          {groups.map(group => (
            <section key={group.key} data-testid={`smle-group-${group.key}`}>
              {status === 'all' && <h2 className="eq-smle-divider">
                <span>{group.title} ({group.items.length})</span>
                {group.key !== 'new' && <small>{group.subtitle}</small>}
              </h2>}
              <div className={viewMode === 'grid' ? 'eq-smle-grid' : 'eq-smle-list'}>
                {group.items.map(item => <LectureRow key={item.lecture.id} item={item} todayKey={todayKey}
                  selected={selectedId === item.lecture.id} onSelect={() => setSelection(item.lecture.id)}
                  onRetrieve={() => { setSelection(item.lecture.id); onRetrieve(item.lecture); }} />)}
              </div>
            </section>
          ))}
        </section>
        <LectureInspector item={selected} todayKey={todayKey} notes={notes}
          anki={selectedId ? lectureAnkiMap[selectedId] : undefined}
          editing={selectedId === editingLectureId} onAnki={onOpenAnkiReview}
          onRetrieve={() => { if (selected) onRetrieve(selected.lecture); }}
          onEdit={() => { if (selected) onEdit(selected.lecture); }} />
      </div>
    </section>
  );
}
