import { useEffect, useState } from 'react';
import type { LectureFormInput, LectureTopic, SmleSettings } from '../types/smle';
import type { SubmitReviewPayload } from '../hooks/useSmleStore';
import { SmleRetrievalModal } from './SmleRetrievalModal';
import { SmleLectureDrawer } from './SmleLectureDrawer';
import { SmleSettingsDrawer } from './SmleSettingsDrawer';
import { SmleWorkspace, type SmleWorkspaceProps } from './smle/SmleWorkspace';
import { smleNoteKey } from './smle/smleNoteDrafts';

export interface SmleViewProps extends Omit<SmleWorkspaceProps,
  'onAdd' | 'onEdit' | 'onRetrieve' | 'onSettings' | 'editingLectureId' | 'preferredLectureId'> {
  initialRetrievalLectureId?: string | null;
  addRequested?: boolean;
  onAddRequestHandled?: () => void;
  hasLinkedHabit: boolean;
  onAddLecture: (input: LectureFormInput) => Promise<LectureTopic>;
  onBulkAddLectures: (rawLines: string, specialty: string) => Promise<number>;
  onUpdateLecture: (lectureId: string, input: LectureFormInput) => Promise<void>;
  onDeleteLecture: (lectureId: string) => Promise<void>;
  onResetLectureSchedule: (lectureId: string) => Promise<void>;
  onSubmitReview: (payload: SubmitReviewPayload) => Promise<void>;
  onUpdateSettings: (partial: Partial<SmleSettings>) => Promise<void>;
  onEnsureLinkedHabit: () => Promise<void>;
  onExportBackup: () => string;
  onImportBackup: (rawJson: string) => Promise<string>;
}

type LectureDrawer = { tab: 'single' | 'bulk'; editing?: LectureTopic };

export function SmleView({
  initialRetrievalLectureId, addRequested, onAddRequestHandled, hasLinkedHabit,
  onAddLecture, onBulkAddLectures, onUpdateLecture, onDeleteLecture, onResetLectureSchedule,
  onSubmitReview, onUpdateSettings, onEnsureLinkedHabit, onExportBackup, onImportBackup,
  ...workspace
}: SmleViewProps) {
  const { lectures, settings, todayKey, notes } = workspace;
  const [retrievalId, setRetrievalId] = useState(initialRetrievalLectureId ?? null);
  const [drawer, setDrawer] = useState<LectureDrawer | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    if (!addRequested) return;
    setDrawer({ tab: 'single' });
    onAddRequestHandled?.();
  }, [addRequested, onAddRequestHandled]);

  const onEdit = (lecture: LectureTopic) => {
    const draft = notes?.drafts.get(smleNoteKey(notes.uid, lecture.id));
    const editing = draft && draft.status !== 'synced' ? { ...lecture, highYieldNotes: draft.text } : lecture;
    setDrawer({ tab: 'single', editing });
  };
  const clearDraft = (lectureId: string) => notes?.drafts.clear(smleNoteKey(notes.uid, lectureId));
  const saveLecture = async (input: LectureFormInput, editingId?: string) => {
    if (editingId) {
      await onUpdateLecture(editingId, input);
      clearDraft(editingId);
    } else {
      await onAddLecture(input);
    }
  };
  const deleteLecture = async (lectureId: string) => {
    await onDeleteLecture(lectureId);
    clearDraft(lectureId);
  };
  const retrievingLecture = lectures.find(lecture => lecture.id === retrievalId) ?? null;

  return (
    <>
      <SmleWorkspace {...workspace} showAddAction={workspace.showAddAction ?? true}
        preferredLectureId={initialRetrievalLectureId} editingLectureId={drawer?.editing?.id}
        onAdd={tab => setDrawer({ tab })} onEdit={onEdit} onRetrieve={lecture => setRetrievalId(lecture.id)}
        onSettings={() => setSettingsOpen(true)} />
      <SmleRetrievalModal lecture={retrievingLecture} settings={settings} todayKey={todayKey}
        onClose={() => setRetrievalId(null)} onSubmitReview={onSubmitReview} />
      {drawer && <SmleLectureDrawer open initialTab={drawer.tab} editingLecture={drawer.editing ?? null}
        todayKey={todayKey} existingSpecialties={[...new Set(lectures.map(lecture => lecture.specialty))]}
        existingTitles={lectures.map(lecture => lecture.title)}
        onClose={() => setDrawer(null)} onSaveSingle={saveLecture} onBulkAdd={onBulkAddLectures}
        onResetSchedule={onResetLectureSchedule} onDelete={deleteLecture} />}
      <SmleSettingsDrawer open={settingsOpen} settings={settings} todayKey={todayKey} hasLinkedHabit={hasLinkedHabit}
        onClose={() => setSettingsOpen(false)} onSaveSettings={onUpdateSettings} onEnsureLinkedHabit={onEnsureLinkedHabit}
        onExportBackup={onExportBackup} onImportBackup={onImportBackup} />
    </>
  );
}
