export type AffinityStageId =
  | 'acquaintance'
  | 'familiar'
  | 'flutter'
  | 'candlelight';

export interface PersonaAffinityRecord {
  score: number;
  turns: number;
  updatedAt: string;
}

export type AffinityStoreMap = Record<string, PersonaAffinityRecord>;

export interface AffinityStageInfo {
  stageId: AffinityStageId;
  stageIndex: number; // 0..3
  label: string;
  subtitle: string;
  minScore: number;
  maxScore: number;
  stageProgress: number; // 0..100 within current stage
  overallProgress: number; // 0..100 overall
  nextStageLabel: string | null;
  isDark: boolean;
  bannerKind: 'sanctuary' | 'evening';
}

export interface AffinityThemeTokens {
  stageId: AffinityStageId;
  isDark: boolean;
  bannerKind: 'sanctuary' | 'evening';
  // Outer shell & chrome
  appBg: string;
  appText: string;
  sidebarBg: string;
  sidebarBorder: string;
  sidebarDivider: string;
  sidebarTitle: string;
  sidebarMobileClose: string;
  modeSwitchTrack: string;
  modeSwitchActiveUser: string;
  modeSwitchInactiveDev: string;
  navActive: string;
  navInactive: string;
  sidebarFooterCard: string;
  sidebarFooterLabel: string;
  headerBg: string;
  headerBorder: string;
  headerMenuBtn: string;
  headerRootText: string;
  headerSlashText: string;
  headerTitleText: string;
  mobileBackdrop: string;
  // Surfaces & borders
  cardBg: string;
  cardBorder: string;
  cardDivider: string;
  cardHeaderTint: string;
  subtleSurface: string;
  subtleSurfaceHover: string;
  selectedSurface: string;
  selectedRing: string;
  inputBg: string;
  inputFocusBg: string;
  inputBorder: string;
  inputFocusBorder: string;
  inputText: string;
  inputPlaceholder: string;
  // Typography
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accentText: string;
  accentTextHover: string;
  // Buttons
  primaryButton: string;
  secondaryButton: string;
  dangerButton: string;
  dangerButtonSolid: string;
  disabledButton: string;
  // Chat bubbles & banners
  userBubble: string;
  assistantBubble: string;
  bannerBg: string;
  bannerImageFilter: string;
  bannerScrim: string;
  bannerKicker: string;
  bannerTitle: string;
  bannerSubtext: string;
  // Portrait & affinity progress
  portraitFilter: string;
  portraitRing: string;
  portraitOverlayGradient: string;
  portraitCardTitle: string;
  portraitCardSubtitle: string;
  progressTrack: string;
  progressFill: string;
  // Switches & icons
  iconBadgeActive: string;
  iconBadgeMuted: string;
  switchTrackOn: string;
  switchTrackOff: string;
  switchKnob: string;
  // Feedback & alerts
  noticeBar: string;
  noticeDismiss: string;
  errorBanner: string;
  errorRetryBtn: string;
  alertBar: string;
  statusSuccessText: string;
  statusErrorText: string;
  statusSuccessBox: string;
  statusErrorBox: string;
  // Swatch preview color for developer slider
  swatchBg: string;
  swatchAccent: string;
}

export const AFFINITY_STORAGE_KEY = 'dao_persona_affinity_v1';
export const DEFAULT_INITIAL_AFFINITY = 12;

export const AFFINITY_STAGE_PRESETS: ReadonlyArray<{
  stageId: AffinityStageId;
  label: string;
  shortLabel: string;
  sampleScore: number;
  rangeText: string;
}> = [
  {
    stageId: 'acquaintance',
    label: '初识浅谈',
    shortLabel: '初识',
    sampleScore: 12,
    rangeText: '0–24',
  },
  {
    stageId: 'familiar',
    label: '渐生熟稔',
    shortLabel: '熟稔',
    sampleScore: 40,
    rangeText: '25–54',
  },
  {
    stageId: 'flutter',
    label: '心动微醺',
    shortLabel: '心动',
    sampleScore: 68,
    rangeText: '55–79',
  },
  {
    stageId: 'candlelight',
    label: '烛光相守',
    shortLabel: '相守',
    sampleScore: 92,
    rangeText: '80–100',
  },
];

export function clampAffinityScore(score: number): number {
  if (!Number.isFinite(score)) return DEFAULT_INITIAL_AFFINITY;
  return Math.max(0, Math.min(100, Math.round(score)));
}

export function resolveAffinityStage(rawScore: number): AffinityStageInfo {
  const score = clampAffinityScore(rawScore);

  if (score < 25) {
    return {
      stageId: 'acquaintance',
      stageIndex: 0,
      label: '初识浅谈',
      subtitle: '温润纸本 · 初见清茶',
      minScore: 0,
      maxScore: 24,
      stageProgress: Math.round((score / 25) * 100),
      overallProgress: score,
      nextStageLabel: '渐生熟稔',
      isDark: false,
      bannerKind: 'sanctuary',
    };
  }

  if (score < 55) {
    return {
      stageId: 'familiar',
      stageIndex: 1,
      label: '渐生熟稔',
      subtitle: '暖杏午后 · 窗边闲谈',
      minScore: 25,
      maxScore: 54,
      stageProgress: Math.round(((score - 25) / 30) * 100),
      overallProgress: score,
      nextStageLabel: '心动微醺',
      isDark: false,
      bannerKind: 'sanctuary',
    };
  }

  if (score < 80) {
    return {
      stageId: 'flutter',
      stageIndex: 2,
      label: '心动微醺',
      subtitle: '暮霞浅酌 · 落日微光',
      minScore: 55,
      maxScore: 79,
      stageProgress: Math.round(((score - 55) / 25) * 100),
      overallProgress: score,
      nextStageLabel: '烛光相守',
      isDark: true,
      bannerKind: 'evening',
    };
  }

  return {
    stageId: 'candlelight',
    stageIndex: 3,
    label: '烛光相守',
    subtitle: '丝绒烛光 · 深夜约会',
    minScore: 80,
    maxScore: 100,
    stageProgress: Math.round(((score - 80) / 20) * 100),
    overallProgress: score,
    nextStageLabel: null,
    isDark: true,
    bannerKind: 'evening',
  };
}

export function calculateTurnAffinityDelta(
  userText: string,
  safetyReplaced: boolean
): number {
  if (safetyReplaced) return 0;
  const trimmed = userText.trim();
  if (!trimmed) return 0;

  // 尊重明确拒绝或冷淡结束，不强行提升好感度
  if (/^(算了|别聊了|闭嘴|滚|不需要|别烦我)/.test(trimmed)) {
    return 0;
  }

  let delta = 2;
  if (trimmed.length >= 18) delta += 1;
  if (trimmed.length >= 45) delta += 1;
  if (/(谢谢|开心|喜欢|温暖|陪我|聊聊|心事|放松|想你|晚安|早安)/.test(trimmed)) {
    delta += 1;
  }
  return Math.min(5, delta);
}

export function loadAffinityStore(): AffinityStoreMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(AFFINITY_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const clean: AffinityStoreMap = {};
    for (const [id, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (entry && typeof entry === 'object') {
        const rec = entry as Partial<PersonaAffinityRecord>;
        clean[id] = {
          score: clampAffinityScore(
            typeof rec.score === 'number' ? rec.score : DEFAULT_INITIAL_AFFINITY
          ),
          turns: typeof rec.turns === 'number' && rec.turns >= 0 ? Math.floor(rec.turns) : 0,
          updatedAt:
            typeof rec.updatedAt === 'string' && rec.updatedAt
              ? rec.updatedAt
              : new Date().toISOString(),
        };
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveAffinityStore(store: AffinityStoreMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AFFINITY_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // 忽略浏览器存储限额异常
  }
}

export function getStageStarterPrompts(stageId: AffinityStageId): readonly string[] {
  switch (stageId) {
    case 'acquaintance':
      return [
        '今天过得有点忙碌，想找个安静的地方慢慢说说话。',
        '最近睡得不太安稳，想顺一顺手头记挂的事。',
        '刚泡好一杯茶，想先和你认识一下，聊聊近况。',
      ];
    case 'familiar':
      return [
        '午后阳光正好，忙里偷闲想和你分享今天的小插曲。',
        '今天遇到一件挺有意思的事，第一时间就想讲给你听。',
        '心里有点乱，想听听你温和又清晰的看法。',
      ];
    case 'flutter':
      return [
        '傍晚起风了，忙完这一阵突然很想和你静静待一会儿。',
        '挑一家安静的小酒馆，慢慢说说最近心里藏着的小事吧。',
        '有些话对别人说不出口，却总想第一时间告诉你。',
      ];
    case 'candlelight':
      return [
        '今晚的晚风刚好，刚忙完就想坐下来和你聊聊今天。',
        '夜色温柔，什么也不想算计，只想听你轻声陪我说说话。',
        '烛光还暖，不用急着说晚安，今晚的时间都留给彼此。',
      ];
  }
}

export function getStageSalutation(stageId: AffinityStageId): {
  label: string;
  subtext: string;
} {
  const hour = new Date().getHours();
  if (stageId === 'acquaintance') {
    if (hour >= 5 && hour < 12) {
      return {
        label: '早安，慢慢开始今天',
        subtext: '清晨安静，不用急着整理思绪，想从哪件小事聊起都可以。',
      };
    }
    if (hour >= 12 && hour < 18) {
      return {
        label: '午后片刻，静心小憩',
        subtext: '把外界的嘈杂先放一放，留一段松弛安静的时间给自己。',
      };
    }
    return {
      label: '夜色温柔，安心聊聊',
      subtext: '忙完一天的事情了，这里没有评判，只有安静的倾听与陪伴。',
    };
  }

  if (stageId === 'familiar') {
    if (hour >= 5 && hour < 12) {
      return {
        label: '早安，窗边已透进暖光',
        subtext: '熟悉的问候总让人安心，今天有什么期待或小烦恼都可以说说。',
      };
    }
    if (hour >= 12 && hour < 18) {
      return {
        label: '午后暖阳，久违的松弛',
        subtext: '像老朋友靠窗而坐，把心里藏着的想法慢慢摊开来聊。',
      };
    }
    return {
      label: '傍晚归来，灯火正好',
      subtext: '卸下一整天的紧绷，陪你慢慢理顺今天的情绪与心事。',
    };
  }

  if (stageId === 'flutter') {
    if (hour >= 5 && hour < 17) {
      return {
        label: '光影微暖，专属慢时光',
        subtext: '躲开外面的喧闹，在咖啡香与轻语里留一段只属于彼此的片刻。',
      };
    }
    return {
      label: '暮霞渐深，心动恰好',
      subtext: '城市灯火刚刚亮起，晚风轻拂，此刻的安静只留给我们。',
    };
  }

  // candlelight
  if (hour >= 5 && hour < 17) {
    return {
      label: '偷得浮生，温柔相约',
      subtext: '不必等到夜幕降临，只要你在身边，随时都是柔软而亲密的约会时刻。',
    };
  }
  return {
    label: '暮色微醺 · 烛光对坐',
    subtext: '夜色已深，烛光还暖，不用急着说晚安，想聊什么我都在听。',
  };
}

const STAGE_THEMES: Record<AffinityStageId, AffinityThemeTokens> = {
  // 阶段 1：初识浅谈（恢复上一次的温润纸本 + 深松绿）
  acquaintance: {
    stageId: 'acquaintance',
    isDark: false,
    bannerKind: 'sanctuary',
    appBg: 'bg-[#F6F3EC]',
    appText: 'text-[#1E1D1B]',
    sidebarBg: 'bg-[#FBF9F4]',
    sidebarBorder: 'border-[#E7E1D6]',
    sidebarDivider: 'border-[#ECE6DA]',
    sidebarTitle: 'text-[#1E1D1B]',
    sidebarMobileClose: 'text-[#6E685E] hover:text-[#1E1D1B]',
    modeSwitchTrack: 'bg-[#EFEAE0]',
    modeSwitchActiveUser: 'bg-[#FFFDF9] text-[#1E1D1B] shadow-xs',
    modeSwitchInactiveDev: 'text-[#6E685E] hover:text-[#1E1D1B]',
    navActive: 'bg-[#2B5246] text-[#FFFDF9]',
    navInactive: 'text-[#57524A] hover:bg-[#EFEAE0] hover:text-[#1E1D1B]',
    sidebarFooterCard: 'bg-[#F3EFE6] hover:bg-[#EAE3D5]',
    sidebarFooterLabel: 'text-[#2B5246]',
    headerBg: 'bg-[#FBF9F4]/95',
    headerBorder: 'border-[#E7E1D6]',
    headerMenuBtn: 'text-[#57524A] hover:text-[#1E1D1B]',
    headerRootText: 'text-[#7A7469]',
    headerSlashText: 'text-[#CEC6B8]',
    headerTitleText: 'text-[#1E1D1B]',
    mobileBackdrop: 'bg-slate-900/30',
    cardBg: 'bg-[#FFFDF9]',
    cardBorder: 'border-[#E7E1D6]',
    cardDivider: 'border-[#ECE6DA]',
    cardHeaderTint: 'bg-gradient-to-r from-[#F6F2E9] via-[#FAF7F1] to-[#FFFDF9]',
    subtleSurface: 'bg-[#F5F1E8]',
    subtleSurfaceHover: 'hover:bg-[#ECE5D8]',
    selectedSurface: 'bg-[#EDF3F0]',
    selectedRing: 'ring-1 ring-[#2B5246]/45',
    inputBg: 'bg-[#FAF8F3]',
    inputFocusBg: 'focus:bg-[#FFFDF9]',
    inputBorder: 'border-[#DDD5C7]',
    inputFocusBorder: 'focus:border-[#2B5246]',
    inputText: 'text-[#1E1D1B]',
    inputPlaceholder: 'placeholder:text-[#958E82]',
    textPrimary: 'text-[#1E1D1B]',
    textSecondary: 'text-[#57524A]',
    textMuted: 'text-[#827B70]',
    accentText: 'text-[#2B5246]',
    accentTextHover: 'hover:text-[#1F3D34]',
    primaryButton: 'bg-[#2B5246] hover:bg-[#224238] text-[#FFFDF9]',
    secondaryButton: 'bg-[#F2EDE3] hover:bg-[#E7E0D3] text-[#45413B]',
    dangerButton: 'bg-[#FBECEE] hover:bg-[#F5DAE0] text-[#9F2D42]',
    dangerButtonSolid: 'bg-[#A63246] hover:bg-[#8E283A] text-[#FFFDF9]',
    disabledButton: 'bg-[#F2EDE3] text-[#A29B8F] cursor-not-allowed',
    userBubble: 'bg-[#2B5246] text-[#FFFDF9]',
    assistantBubble: 'bg-[#F3EFE6] text-[#1E1D1B]',
    bannerBg: 'bg-[#EFEAE0]',
    bannerImageFilter: 'brightness-[1.01] saturate-[0.95]',
    bannerScrim: 'from-[#1E1D1B]/72 via-[#1E1D1B]/25 to-transparent',
    bannerKicker: 'text-[#EFE6D5]',
    bannerTitle: 'text-[#FFFDF9]',
    bannerSubtext: 'text-[#F6F1E7]/90',
    portraitFilter: 'brightness-[1.04] contrast-[0.97] saturate-[0.92]',
    portraitRing: 'ring-1 ring-[#2B5246]/25',
    portraitOverlayGradient: 'from-[#1E1D1B]/75 via-[#1E1D1B]/30 to-transparent',
    portraitCardTitle: 'text-[#FFFDF9]',
    portraitCardSubtitle: 'text-[#EFE8DC]',
    progressTrack: 'bg-[#E5DEC9]',
    progressFill: 'bg-[#2B5246]',
    iconBadgeActive: 'bg-[#E7F0EC] text-[#2B5246]',
    iconBadgeMuted: 'bg-[#F2EDE3] text-[#7A7469]',
    switchTrackOn: 'bg-[#2B5246]',
    switchTrackOff: 'bg-[#D6CFC2]',
    switchKnob: 'bg-[#FFFDF9]',
    noticeBar: 'bg-[#FFFDF9] border-[#E4DDD0] text-[#45413B]',
    noticeDismiss: 'text-[#8C867A] hover:text-[#1E1D1B]',
    errorBanner: 'bg-[#FDF0F2] text-[#9A2A3E]',
    errorRetryBtn: 'bg-white text-[#9A2A3E] hover:bg-[#F9E3E7]',
    alertBar: 'bg-[#FFFDF9] border-[#E6D4B8] text-[#7A5421]',
    statusSuccessText: 'text-[#2B5246]',
    statusErrorText: 'text-[#A63246]',
    statusSuccessBox: 'bg-[#EDF5F1] text-[#22443A]',
    statusErrorBox: 'bg-[#FDF0F2] text-[#9A2A3E]',
    swatchBg: '#F6F3EC',
    swatchAccent: '#2B5246',
  },

  // 阶段 2：渐生熟稔（暖杏午后 + 温润琥珀红棕）
  familiar: {
    stageId: 'familiar',
    isDark: false,
    bannerKind: 'sanctuary',
    appBg: 'bg-[#F6EEE4]',
    appText: 'text-[#261E19]',
    sidebarBg: 'bg-[#FAF3EA]',
    sidebarBorder: 'border-[#E8D8C6]',
    sidebarDivider: 'border-[#EFE1D1]',
    sidebarTitle: 'text-[#261E19]',
    sidebarMobileClose: 'text-[#7A6759] hover:text-[#261E19]',
    modeSwitchTrack: 'bg-[#EFE3D4]',
    modeSwitchActiveUser: 'bg-[#FFFBF5] text-[#261E19] shadow-xs',
    modeSwitchInactiveDev: 'text-[#7A6759] hover:text-[#261E19]',
    navActive: 'bg-[#8C4B38] text-[#FFFBF5]',
    navInactive: 'text-[#645348] hover:bg-[#EFE3D4] hover:text-[#261E19]',
    sidebarFooterCard: 'bg-[#F3E7D8] hover:bg-[#EADACA]',
    sidebarFooterLabel: 'text-[#8C4B38]',
    headerBg: 'bg-[#FAF3EA]/95',
    headerBorder: 'border-[#E8D8C6]',
    headerMenuBtn: 'text-[#645348] hover:text-[#261E19]',
    headerRootText: 'text-[#857061]',
    headerSlashText: 'text-[#D6C2AE]',
    headerTitleText: 'text-[#261E19]',
    mobileBackdrop: 'bg-stone-900/35',
    cardBg: 'bg-[#FFFBF5]',
    cardBorder: 'border-[#E8D8C6]',
    cardDivider: 'border-[#EFE1D1]',
    cardHeaderTint: 'bg-gradient-to-r from-[#F7EADF] via-[#FBF3EB] to-[#FFFBF5]',
    subtleSurface: 'bg-[#F6ECE0]',
    subtleSurfaceHover: 'hover:bg-[#EDE0D0]',
    selectedSurface: 'bg-[#F7E9E2]',
    selectedRing: 'ring-1 ring-[#8C4B38]/45',
    inputBg: 'bg-[#FBF5EC]',
    inputFocusBg: 'focus:bg-[#FFFBF5]',
    inputBorder: 'border-[#E1CEBA]',
    inputFocusBorder: 'focus:border-[#8C4B38]',
    inputText: 'text-[#261E19]',
    inputPlaceholder: 'placeholder:text-[#9E8978]',
    textPrimary: 'text-[#261E19]',
    textSecondary: 'text-[#615044]',
    textMuted: 'text-[#8A7566]',
    accentText: 'text-[#8C4B38]',
    accentTextHover: 'hover:text-[#6E3929]',
    primaryButton: 'bg-[#8C4B38] hover:bg-[#763D2C] text-[#FFFBF5]',
    secondaryButton: 'bg-[#F2E5D6] hover:bg-[#E7D6C3] text-[#4E3E34]',
    dangerButton: 'bg-[#FBEAE8] hover:bg-[#F5D6D2] text-[#A23532]',
    dangerButtonSolid: 'bg-[#A63532] hover:bg-[#8E2B28] text-[#FFFBF5]',
    disabledButton: 'bg-[#F2E5D6] text-[#AC9887] cursor-not-allowed',
    userBubble: 'bg-[#8C4B38] text-[#FFFBF5]',
    assistantBubble: 'bg-[#F4E9DC] text-[#261E19]',
    bannerBg: 'bg-[#EFE2D3]',
    bannerImageFilter: 'brightness-[1.02] sepia-[0.12] saturate-[1.06]',
    bannerScrim: 'from-[#2A1D16]/76 via-[#2A1D16]/28 to-transparent',
    bannerKicker: 'text-[#F5DFC2]',
    bannerTitle: 'text-[#FFFBF5]',
    bannerSubtext: 'text-[#FAF0E4]/92',
    portraitFilter: 'brightness-[1.02] sepia-[0.06] saturate-[1.02]',
    portraitRing: 'ring-1 ring-[#B37D4E]/40',
    portraitOverlayGradient: 'from-[#261A14]/78 via-[#261A14]/32 to-transparent',
    portraitCardTitle: 'text-[#FFFBF5]',
    portraitCardSubtitle: 'text-[#F3E5D6]',
    progressTrack: 'bg-[#E9DAC9]',
    progressFill: 'bg-[#9E563F]',
    iconBadgeActive: 'bg-[#F6E6DC] text-[#8C4B38]',
    iconBadgeMuted: 'bg-[#F3E8DB] text-[#857061]',
    switchTrackOn: 'bg-[#8C4B38]',
    switchTrackOff: 'bg-[#D9C7B4]',
    switchKnob: 'bg-[#FFFBF5]',
    noticeBar: 'bg-[#FFFBF5] border-[#E5D3BE] text-[#4E3E34]',
    noticeDismiss: 'text-[#8C7768] hover:text-[#261E19]',
    errorBanner: 'bg-[#FCECEB] text-[#9E2E2B]',
    errorRetryBtn: 'bg-white text-[#9E2E2B] hover:bg-[#F9DCDA]',
    alertBar: 'bg-[#FFFBF5] border-[#E3C6A4] text-[#7D4A21]',
    statusSuccessText: 'text-[#8C4B38]',
    statusErrorText: 'text-[#A63532]',
    statusSuccessBox: 'bg-[#F7EBE2] text-[#763D2C]',
    statusErrorBox: 'bg-[#FCECEB] text-[#9E2E2B]',
    swatchBg: '#F6EEE4',
    swatchAccent: '#8C4B38',
  },

  // 阶段 3：心动微醺（暮霞浅酌 + 落日玫瑰）
  flutter: {
    stageId: 'flutter',
    isDark: true,
    bannerKind: 'evening',
    appBg: 'bg-[#241A1F]',
    appText: 'text-[#F8F0EB]',
    sidebarBg: 'bg-[#21181D]',
    sidebarBorder: 'border-[#3C2D35]',
    sidebarDivider: 'border-[#382931]',
    sidebarTitle: 'text-[#FBF4F0]',
    sidebarMobileClose: 'text-[#C8B5AF] hover:text-[#FFF8F5]',
    modeSwitchTrack: 'bg-[#31242B]',
    modeSwitchActiveUser: 'bg-[#46333D] text-[#FFF8F5] shadow-xs',
    modeSwitchInactiveDev: 'text-[#C8B5AF] hover:text-[#FFF8F5]',
    navActive: 'bg-[#B34B61] text-[#FFF8F5]',
    navInactive: 'text-[#D6C4BE] hover:bg-[#32242B] hover:text-[#FFF8F5]',
    sidebarFooterCard: 'bg-[#2E2228] hover:bg-[#3A2B33]',
    sidebarFooterLabel: 'text-[#E8C8A2]',
    headerBg: 'bg-[#21181D]/95',
    headerBorder: 'border-[#3C2D35]',
    headerMenuBtn: 'text-[#D6C4BE] hover:text-[#FFF8F5]',
    headerRootText: 'text-[#B5A19C]',
    headerSlashText: 'text-[#5A454F]',
    headerTitleText: 'text-[#FBF4F0]',
    mobileBackdrop: 'bg-black/55',
    cardBg: 'bg-[#2D2127]',
    cardBorder: 'border-[#423139]',
    cardDivider: 'border-[#3D2D35]',
    cardHeaderTint: 'bg-gradient-to-r from-[#38262E] via-[#31232A] to-[#2D2127]',
    subtleSurface: 'bg-[#35272E]',
    subtleSurfaceHover: 'hover:bg-[#413039]',
    selectedSurface: 'bg-[#452733]',
    selectedRing: 'ring-1 ring-[#D4657C]',
    inputBg: 'bg-[#35272E]',
    inputFocusBg: 'focus:bg-[#3B2B33]',
    inputBorder: 'border-[#4D3943]',
    inputFocusBorder: 'focus:border-[#D4657C]',
    inputText: 'text-[#FBF4F0]',
    inputPlaceholder: 'placeholder:text-[#A38F8A]',
    textPrimary: 'text-[#FBF4F0]',
    textSecondary: 'text-[#D5C3BD]',
    textMuted: 'text-[#AF9B95]',
    accentText: 'text-[#E8C8A2]',
    accentTextHover: 'hover:text-[#F8DFC0]',
    primaryButton: 'bg-[#B34B61] hover:bg-[#C6576F] text-[#FFF8F5]',
    secondaryButton: 'bg-[#3B2C34] hover:bg-[#493640] text-[#EFE3DD]',
    dangerButton: 'bg-[#492530] hover:bg-[#5B2E3C] text-[#F9C6D1]',
    dangerButtonSolid: 'bg-[#C4445E] hover:bg-[#D6506B] text-[#FFF8F5]',
    disabledButton: 'bg-[#362830] text-[#8E7B76] cursor-not-allowed',
    userBubble: 'bg-[#B34B61] text-[#FFF8F5]',
    assistantBubble: 'bg-[#372930] text-[#F8F0EB]',
    bannerBg: 'bg-[#33242C]',
    bannerImageFilter: 'brightness-[1.06] contrast-[0.96] saturate-[1.05]',
    bannerScrim: 'from-[#241A1F]/88 via-[#241A1F]/35 to-transparent',
    bannerKicker: 'text-[#E8C8A2]',
    bannerTitle: 'text-[#FFF9F5]',
    bannerSubtext: 'text-[#EFE4DE]/92',
    portraitFilter: 'brightness-[1.02] saturate-[1.04]',
    portraitRing: 'ring-1 ring-[#E8C8A2]/45',
    portraitOverlayGradient: 'from-[#2D2127] via-[#2D2127]/65 to-transparent',
    portraitCardTitle: 'text-[#FFF9F5]',
    portraitCardSubtitle: 'text-[#DFCFC8]',
    progressTrack: 'bg-[#46343D]',
    progressFill: 'bg-[#D4657C]',
    iconBadgeActive: 'bg-[#452733] text-[#E8C8A2]',
    iconBadgeMuted: 'bg-[#382931] text-[#B5A19C]',
    switchTrackOn: 'bg-[#D4657C]',
    switchTrackOff: 'bg-[#57424C]',
    switchKnob: 'bg-[#FFF8F5]',
    noticeBar: 'bg-[#33242C] border-[#4B3741] text-[#F2E6E0]',
    noticeDismiss: 'text-[#B5A19C] hover:text-[#FFF8F5]',
    errorBanner: 'bg-[#48232E] text-[#FACAD4]',
    errorRetryBtn: 'bg-[#5E2E3C] text-[#FFF5F7] hover:bg-[#713748]',
    alertBar: 'bg-[#38232C] border-[#6A3B49] text-[#F8D2DB]',
    statusSuccessText: 'text-[#E8C8A2]',
    statusErrorText: 'text-[#F8B0C0]',
    statusSuccessBox: 'bg-[#3C2B32] text-[#EED0AB]',
    statusErrorBox: 'bg-[#48232E] text-[#FACAD4]',
    swatchBg: '#241A1F',
    swatchAccent: '#B34B61',
  },

  // 阶段 4：烛光相守（丝绒暮黑 + 玫瑰酒红 + 香槟金）
  candlelight: {
    stageId: 'candlelight',
    isDark: true,
    bannerKind: 'evening',
    appBg: 'bg-[#120E10]',
    appText: 'text-[#F6EFEA]',
    sidebarBg: 'bg-[#171114]',
    sidebarBorder: 'border-[#2C2126]',
    sidebarDivider: 'border-[#2A1F24]',
    sidebarTitle: 'text-[#F8F1EC]',
    sidebarMobileClose: 'text-[#B8A6A0] hover:text-[#FFF8F5]',
    modeSwitchTrack: 'bg-[#241B1F]',
    modeSwitchActiveUser: 'bg-[#36272E] text-[#FFF8F5] shadow-xs',
    modeSwitchInactiveDev: 'text-[#B8A6A0] hover:text-[#FFF8F5]',
    navActive: 'bg-[#9E3B52] text-[#FFF8F5]',
    navInactive: 'text-[#C8B7B0] hover:bg-[#241B1F] hover:text-[#FFF8F5]',
    sidebarFooterCard: 'bg-[#22191E] hover:bg-[#2D2127]',
    sidebarFooterLabel: 'text-[#E3C199]',
    headerBg: 'bg-[#171114]/95',
    headerBorder: 'border-[#2C2126]',
    headerMenuBtn: 'text-[#C8B7B0] hover:text-[#FFF8F5]',
    headerRootText: 'text-[#A5928C]',
    headerSlashText: 'text-[#4D3B43]',
    headerTitleText: 'text-[#F8F1EC]',
    mobileBackdrop: 'bg-black/65',
    cardBg: 'bg-[#1A1417]',
    cardBorder: 'border-[#2F2429]',
    cardDivider: 'border-[#2D2227]',
    cardHeaderTint: 'bg-gradient-to-r from-[#24191E] via-[#1E161A] to-[#1A1417]',
    subtleSurface: 'bg-[#231B1F]',
    subtleSurfaceHover: 'hover:bg-[#2D2228]',
    selectedSurface: 'bg-[#2E1B22]',
    selectedRing: 'ring-1 ring-[#C2546D]',
    inputBg: 'bg-[#231B1F]',
    inputFocusBg: 'focus:bg-[#281F24]',
    inputBorder: 'border-[#382B31]',
    inputFocusBorder: 'focus:border-[#C2546D]',
    inputText: 'text-[#F7F0EB]',
    inputPlaceholder: 'placeholder:text-[#8E7C77]',
    textPrimary: 'text-[#F8F1EC]',
    textSecondary: 'text-[#C8B7B0]',
    textMuted: 'text-[#9E8B86]',
    accentText: 'text-[#E3C199]',
    accentTextHover: 'hover:text-[#F5DCBC]',
    primaryButton: 'bg-[#9E3B52] hover:bg-[#B44660] text-[#FFF8F5]',
    secondaryButton: 'bg-[#281E23] hover:bg-[#35282E] text-[#E9DCD5]',
    dangerButton: 'bg-[#361B23] hover:bg-[#49222D] text-[#F5B7C4]',
    dangerButtonSolid: 'bg-[#B43B52] hover:bg-[#C9455E] text-[#FFF8F5]',
    disabledButton: 'bg-[#251C20] text-[#766662] cursor-not-allowed',
    userBubble: 'bg-[#9E3B52] text-[#FFF8F5]',
    assistantBubble: 'bg-[#251D21] text-[#F5EDE8]',
    bannerBg: 'bg-[#231A1E]',
    bannerImageFilter: 'brightness-[0.98] contrast-[1.03] saturate-[1.06]',
    bannerScrim: 'from-[#120E10]/90 via-[#120E10]/38 to-transparent',
    bannerKicker: 'text-[#E3C199]',
    bannerTitle: 'text-[#FFF8F4]',
    bannerSubtext: 'text-[#EADFD8]/90',
    portraitFilter: 'brightness-[0.99] contrast-[1.04] saturate-[1.06]',
    portraitRing: 'ring-1 ring-[#D8B48A]/45',
    portraitOverlayGradient: 'from-[#1A1417] via-[#1A1417]/65 to-transparent',
    portraitCardTitle: 'text-[#FFF8F4]',
    portraitCardSubtitle: 'text-[#D5C5BE]',
    progressTrack: 'bg-[#2E2328]',
    progressFill: 'bg-[#C2546D]',
    iconBadgeActive: 'bg-[#2E1B22] text-[#E3C199]',
    iconBadgeMuted: 'bg-[#251C20] text-[#9E8B86]',
    switchTrackOn: 'bg-[#C2546D]',
    switchTrackOff: 'bg-[#46363D]',
    switchKnob: 'bg-[#FFF8F5]',
    noticeBar: 'bg-[#1C1519] border-[#34272D] text-[#E9DCD5]',
    noticeDismiss: 'text-[#9E8B86] hover:text-[#FFF8F5]',
    errorBanner: 'bg-[#341A21] text-[#F8C4CE]',
    errorRetryBtn: 'bg-[#4B242F] text-[#FFF4F6] hover:bg-[#5E2D3B]',
    alertBar: 'bg-[#26191E] border-[#5C313E] text-[#F5CCD5]',
    statusSuccessText: 'text-[#E3C199]',
    statusErrorText: 'text-[#F5A8B8]',
    statusSuccessBox: 'bg-[#2B2024] text-[#E6C8A4]',
    statusErrorBox: 'bg-[#361B23] text-[#F7C3CE]',
    swatchBg: '#120E10',
    swatchAccent: '#9E3B52',
  },
};

export function getAffinityTheme(score: number): AffinityThemeTokens {
  const { stageId } = resolveAffinityStage(score);
  return STAGE_THEMES[stageId];
}
