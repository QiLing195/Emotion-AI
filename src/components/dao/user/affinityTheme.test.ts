import { describe, expect, it } from 'vitest';
import {
  AFFINITY_STAGE_PRESETS,
  DEFAULT_INITIAL_AFFINITY,
  calculateTurnAffinityDelta,
  clampAffinityScore,
  getAffinityTheme,
  resolveAffinityStage,
} from './affinityTheme';

describe('affinityTheme 4-stage progression', () => {
  it('defaults new personas to Stage 1 warm archival paper (acquaintance)', () => {
    const stage = resolveAffinityStage(DEFAULT_INITIAL_AFFINITY);
    const theme = getAffinityTheme(DEFAULT_INITIAL_AFFINITY);
    expect(stage.stageId).toBe('acquaintance');
    expect(stage.label).toBe('初识浅谈');
    expect(stage.isDark).toBe(false);
    expect(theme.appBg).toBe('bg-[#F6F3EC]');
    expect(theme.bannerKind).toBe('sanctuary');
  });

  it('transitions cleanly across all 4 stage boundaries (25 / 55 / 80)', () => {
    expect(resolveAffinityStage(0).stageId).toBe('acquaintance');
    expect(resolveAffinityStage(24).stageId).toBe('acquaintance');
    expect(resolveAffinityStage(25).stageId).toBe('familiar');
    expect(resolveAffinityStage(54).stageId).toBe('familiar');
    expect(resolveAffinityStage(55).stageId).toBe('flutter');
    expect(resolveAffinityStage(79).stageId).toBe('flutter');
    expect(resolveAffinityStage(80).stageId).toBe('candlelight');
    expect(resolveAffinityStage(100).stageId).toBe('candlelight');
  });

  it('maps each developer preset to its matching stage and valid theme tokens', () => {
    for (const preset of AFFINITY_STAGE_PRESETS) {
      const stage = resolveAffinityStage(preset.sampleScore);
      const theme = getAffinityTheme(preset.sampleScore);
      expect(stage.stageId).toBe(preset.stageId);
      expect(theme.stageId).toBe(preset.stageId);
      expect(theme.appBg.length).toBeGreaterThan(0);
      expect(theme.primaryButton.length).toBeGreaterThan(0);
    }
  });

  it('freezes affinity growth when safety replacement triggers or user refuses', () => {
    expect(calculateTurnAffinityDelta('今天很开心谢谢你陪我聊天', true)).toBe(0);
    expect(calculateTurnAffinityDelta('别聊了，我现在不想说话', false)).toBe(0);
    expect(calculateTurnAffinityDelta('   ', false)).toBe(0);
  });

  it('grants bounded +2 to +5 affinity for genuine companionship turns', () => {
    const shortDelta = calculateTurnAffinityDelta('你好呀', false);
    const heartfeltDelta = calculateTurnAffinityDelta(
      '今天加班到很晚，谢谢你一直温柔地陪我聊聊心事，感觉轻松多了。',
      false
    );
    expect(shortDelta).toBeGreaterThanOrEqual(2);
    expect(heartfeltDelta).toBeGreaterThanOrEqual(4);
    expect(heartfeltDelta).toBeLessThanOrEqual(5);
    expect(clampAffinityScore(135)).toBe(100);
    expect(clampAffinityScore(-10)).toBe(0);
  });
});
