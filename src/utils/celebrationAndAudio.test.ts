import assert from 'node:assert/strict';
import test from 'node:test';
import {
  celebrate,
  getCelebrationToastMessage,
  habitCelebration,
  notifyHabitUndo,
  runCelebrationBatch,
  subscribeCelebrations,
  type Celebration,
} from './celebration';
import {
  CRYSTAL_STEP_SCALE,
  getCueNotePlan,
  getStepNoteFrequency,
} from './crystalDewAudio';
import { getTierParticleCount } from '../components/ui/CelebrationOverlay';
import { loadSoundPreference, SOUND_STORAGE_KEY } from '../hooks/useSoundPreference';

test('habitCelebration classifies all 4 tiers accurately and suppresses undo/non-today', () => {
  // Tier 1: Multi-step progress strictly before penultimate (target = 5, count = 1..3)
  assert.equal(habitCelebration(true, 0, 1, 5, false), 'increment');
  assert.equal(habitCelebration(true, 1, 2, 5, false), 'increment');
  assert.equal(habitCelebration(true, 2, 3, 5, false), 'increment');

  // Tier 2: Penultimate anticipation (count === target - 1 for target >= 2)
  assert.equal(habitCelebration(true, 3, 4, 5, false), 'penultimate');
  assert.equal(habitCelebration(true, 0, 1, 2, false), 'penultimate');
  assert.equal(habitCelebration(true, 1, 2, 3, false), 'penultimate');

  // Tier 3: Full habit completion (single-count & multi-count)
  assert.equal(habitCelebration(true, 4, 5, 5, false), 'habit-complete');
  assert.equal(habitCelebration(true, 0, 1, 1, false), 'habit-complete');

  // Tier 4: 100% daily completion (first perfect day)
  assert.equal(habitCelebration(true, 4, 5, 5, true), 'all-done');
  assert.equal(habitCelebration(true, 0, 1, 1, true), 'all-done');

  // Decrement / Undo / Past or Future day -> never celebrate
  assert.equal(habitCelebration(true, 4, 3, 5, false), null);
  assert.equal(habitCelebration(true, 1, 0, 1, false), null);
  assert.equal(habitCelebration(false, 0, 1, 1, true), null);
  assert.equal(habitCelebration(false, 3, 4, 5, false), null);
});

test('runCelebrationBatch coalesces multi-step segment jumps into one final celebration and undo fires zero particles', () => {
  const events: Celebration[] = [];
  const unsub = subscribeCelebrations(event => events.push(event));

  try {
    runCelebrationBatch(() => {
      celebrate('increment', '#68A0DF', { habitId: 'h1', step: 1, target: 5 });
      celebrate('increment', '#68A0DF', { habitId: 'h1', step: 2, target: 5 });
      celebrate('increment', '#68A0DF', { habitId: 'h1', step: 3, target: 5 });
      celebrate('penultimate', '#68A0DF', { habitId: 'h1', step: 4, target: 5 });
    });

    assert.equal(events.length, 1);
    assert.equal(events[0].tier, 'penultimate');
    assert.equal(events[0].step, 4);

    // Undo / decrement must not dispatch any visual celebration event
    events.length = 0;
    notifyHabitUndo();
    assert.equal(events.length, 0);
  } finally {
    unsub();
  }
});

test('getTierParticleCount stays within exact 4-tier budgets and scales Tier 1 with progress', () => {
  const tier1Early = getTierParticleCount('increment', 1, 5);
  const tier1Mid = getTierParticleCount('increment', 3, 5);
  assert.ok(tier1Early >= 10 && tier1Early <= 16, `expected 10..16, got ${tier1Early}`);
  assert.ok(tier1Mid >= 10 && tier1Mid <= 16, `expected 10..16, got ${tier1Mid}`);
  assert.ok(tier1Mid > tier1Early, 'Tier 1 particle count should scale up with step/target');

  const tier2 = getTierParticleCount('penultimate', 4, 5);
  assert.ok(tier2 >= 18 && tier2 <= 22, `expected 18..22, got ${tier2}`);

  const tier3 = getTierParticleCount('habit-complete', 5, 5);
  assert.ok(tier3 >= 32 && tier3 <= 45, `expected 32..45, got ${tier3}`);

  const tier4 = getTierParticleCount('all-done', 1, 1);
  assert.ok(tier4 >= 100 && tier4 <= 130, `expected 100..130, got ${tier4}`);
});

test('getCelebrationToastMessage returns Arabic celebratory toasts for Tier 3 & 4 only', () => {
  assert.equal(getCelebrationToastMessage({ tier: 'increment', color: '#E5B87B' }), null);
  assert.equal(getCelebrationToastMessage({ tier: 'penultimate', color: '#E5B87B' }), null);
  assert.equal(
    getCelebrationToastMessage({ tier: 'habit-complete', color: '#56B881', habitTitle: 'شرب الماء' }),
    'أحسنت! أتممت «شرب الماء» ✨',
  );
  assert.equal(
    getCelebrationToastMessage({ tier: 'all-done', color: '#E5B87B' }),
    'أنجزت جميع عادات اليوم! 🏆',
  );
});

test('Crystal & Dew audio engine defines ascending scale and all 5 musical cue plans', () => {
  // Ascending pentatonic/major crystal scale
  for (let i = 1; i < CRYSTAL_STEP_SCALE.length; i++) {
    assert.ok(
      CRYSTAL_STEP_SCALE[i] > CRYSTAL_STEP_SCALE[i - 1],
      `scale note ${i} should be higher than note ${i - 1}`,
    );
  }

  // Step frequency ascends with step index and scales cleanly for targets > 8
  assert.equal(getStepNoteFrequency(1, 5), 523.25);
  assert.equal(getStepNoteFrequency(2, 5), 587.33);
  assert.equal(getStepNoteFrequency(5, 5), 880.0);
  assert.ok(getStepNoteFrequency(10, 12) > getStepNoteFrequency(2, 12));

  // Cue plans
  const stepPlan = getCueNotePlan('step', 3, 5);
  assert.equal(stepPlan.length, 1);
  assert.equal(stepPlan[0].freq, 659.25);

  const penPlan = getCueNotePlan('penultimate');
  assert.equal(penPlan.length, 2);
  assert.ok(penPlan[1].freq > penPlan[0].freq);
  assert.ok(penPlan[1].offsetSec > penPlan[0].offsetSec);

  const completePlan = getCueNotePlan('complete');
  assert.equal(completePlan.length, 5);
  assert.equal(completePlan[0].freq, 523.25);
  assert.equal(completePlan[4].freq, 1174.66);

  const allDonePlan = getCueNotePlan('all-done');
  assert.ok(allDonePlan.length >= 9);
  assert.ok(allDonePlan.some(note => note.warmth === true));

  const undoPlan = getCueNotePlan('undo');
  assert.equal(undoPlan.length, 2);
  assert.ok(undoPlan[1].freq < undoPlan[0].freq, 'undo cue should descend softly');
});

test('loadSoundPreference defaults to enabled and respects stored toggle state', () => {
  assert.equal(loadSoundPreference({ getItem: () => null }), true);
  assert.equal(loadSoundPreference({ getItem: key => (key === SOUND_STORAGE_KEY ? 'on' : null) }), true);
  assert.equal(loadSoundPreference({ getItem: key => (key === SOUND_STORAGE_KEY ? 'off' : null) }), false);
  assert.equal(loadSoundPreference({ getItem: key => (key === SOUND_STORAGE_KEY ? '0' : null) }), false);
  assert.equal(loadSoundPreference({ getItem: key => (key === SOUND_STORAGE_KEY ? 'false' : null) }), false);
});
