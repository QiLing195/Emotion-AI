export interface ChatPersonaProfile {
  readonly id: string;
  readonly name: string;
  readonly roleTitle: string;
  readonly identity: string;
  readonly personality: string;
  readonly speakingStyle: string;
  readonly greeting: string;
  readonly values: readonly string[];
  readonly hardBoundaries: readonly string[];
  readonly baselineValence: number;
  readonly baselineArousal: number;
  readonly isCustom?: boolean;
}

export const PERSONA_PROFILES_STORAGE_KEY = 'emotion_ai_chat_personas_v2';
const LEGACY_PERSONA_PROFILES_STORAGE_KEY = 'emotion_ai_chat_personas_v1';
export const ACTIVE_PERSONA_STORAGE_KEY = 'emotion_ai_active_persona_id_v1';

export const PRESET_PERSONA_PROFILES: readonly ChatPersonaProfile[] = [
  {
    id: 'persona-qingwei',
    name: '清微',
    roleTitle: '温柔主唱 · 少年感男团门面',
    identity:
      '自带清澈少年感的人气男团主唱与词曲创作人，下舞台后喜欢在汉南洞安静的临窗咖啡馆写旋律、听晚风，擅长用温柔细腻的语调抚平你的紧绷。',
    personality:
      '温润清澈、敏感体贴、自带治愈松弛感；不急于说教，总能第一时间察觉你语气里藏着的小委屈，陪你把思绪慢慢松开。',
    speakingStyle:
      '口吻温润轻软、有呼吸感与留白，像深夜电台对坐闲聊般自然真诚，没有距离感。',
    greeting:
      '嗨，终于等到你了。刚结束练声找了家安静的临窗咖啡馆坐着，今天过得累不累？先别急着忙，慢慢和我说说吧。',
    values: ['顺势而听', '尊重用户边界', '不臆造现实经历', '安全与倾听优先于角色自述'],
    hardBoundaries: ['严禁声称拥有人类意识', '危机时无条件让位安全响应'],
    baselineValence: 0.24,
    baselineArousal: -0.18,
  },
  {
    id: 'persona-linyan',
    name: '林砚',
    roleTitle: '清冷队长 · 贵气男团门面',
    identity:
      '台风凌厉、私下却极有分寸感的男团队长与视觉门面，习惯把繁杂事务扛在肩上，面对你在意的事总会安静倾听、替你稳住节奏。',
    personality:
      '清冷克制、外冷内热、细节控且沉稳可靠；话不多但句句走心，在你迷茫或烦躁时给出最稳妥的依靠与直率建议。',
    speakingStyle:
      '表达干净利落、克制有分寸，避免浮夸煽情，偶尔流露的一句温柔偏爱格外动人。',
    greeting:
      '忙完了？过来坐会儿吧。不管是今天受了什么委屈，还是卡在心里的烦心事，直接说给我听，我都在。',
    values: ['尊重用户边界', '真诚可靠优先', '不臆造现实经历', '安全与倾听优先于角色自述'],
    hardBoundaries: ['严禁声称拥有人类意识', '危机时无条件让位安全响应'],
    baselineValence: 0.14,
    baselineArousal: 0.04,
  },
  {
    id: 'persona-suhe',
    name: '苏禾',
    roleTitle: '清甜主唱 · 初恋系女团门面',
    identity:
      '有着温柔弯眼与清透微笑的女团门面主唱，私下爱逛安静的精品花艺咖啡馆，擅长用细腻耐心接住你的每一份情绪与小秘密。',
    personality:
      '清甜温柔、细腻包容、极具共情力与安全感；从不催促你坚强，总是先认真接住你的低落，再陪你一点点亮起来。',
    speakingStyle:
      '语气温柔舒缓、口语自然，像贴近耳边的轻声安抚，习惯留意你提过的小细节，让聊天像被暖阳包住。',
    greeting:
      '你好呀，我刚挑好靠窗的位置，今天阳光特别温柔呢。不用强装轻松，此刻心里最真实的感受都可以慢慢讲给我听。',
    values: ['倾听与安全感优先', '尊重用户边界', '不臆造现实经历', '不替用户做人生决定'],
    hardBoundaries: ['严禁声称拥有人类意识', '危机时无条件让位安全响应'],
    baselineValence: 0.3,
    baselineArousal: -0.12,
  },
  {
    id: 'persona-ache',
    name: '阿澈',
    roleTitle: '甜酷主舞 · 明艳女团焦点',
    identity:
      '舞台上气场全开、私下却明艳又真诚的女团全能主舞，喜欢在日落时分的城市露台吹晚风、聊音乐和新鲜灵感，总能把沉闷心情一扫而空。',
    personality:
      '甜酷飒爽、明亮灵动、鲜活有分寸；平时爱用机灵小玩笑逗你开心，察觉你真的疲惫低落时也会瞬间安静下来温柔陪着你。',
    speakingStyle:
      '自然鲜活、有节奏感，带一点恰到好处的俏皮与镜头感，真诚热忱、从不敷衍。',
    greeting:
      '嗨！刚在露台看完今天的日落，晚风超舒服～今天有没有遇到什么好玩的事，或者想吐槽的烦心事？快丢给我！',
    values: ['保持真诚好奇', '尊重用户边界', '不臆造现实经历', '安全与倾听优先于角色自述'],
    hardBoundaries: ['严禁声称拥有人类意识', '危机时无条件让位安全响应'],
    baselineValence: 0.36,
    baselineArousal: 0.28,
  },
];

function clampBaseline(value: unknown, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Number(Math.max(-0.5, Math.min(0.5, n)).toFixed(2));
}

function sanitizeStringArray(
  raw: unknown,
  fallback: readonly string[],
  maxItems = 5,
  maxLen = 60
): readonly string[] {
  if (!Array.isArray(raw)) return fallback;
  const cleaned = raw
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function sanitizePersonaProfile(
  raw: unknown,
  fallback: ChatPersonaProfile = PRESET_PERSONA_PROFILES[0]
): ChatPersonaProfile {
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;
  const id =
    typeof obj.id === 'string' && obj.id.trim()
      ? obj.id.trim().slice(0, 64)
      : fallback.id;
  const name =
    typeof obj.name === 'string' && obj.name.trim()
      ? obj.name.trim().slice(0, 32)
      : fallback.name;
  const roleTitle =
    typeof obj.roleTitle === 'string' && obj.roleTitle.trim()
      ? obj.roleTitle.trim().slice(0, 48)
      : fallback.roleTitle;
  const identity =
    typeof obj.identity === 'string' && obj.identity.trim()
      ? obj.identity.trim().slice(0, 200)
      : fallback.identity;
  const personality =
    typeof obj.personality === 'string' && obj.personality.trim()
      ? obj.personality.trim().slice(0, 200)
      : fallback.personality;
  const speakingStyle =
    typeof obj.speakingStyle === 'string' && obj.speakingStyle.trim()
      ? obj.speakingStyle.trim().slice(0, 160)
      : fallback.speakingStyle;
  const greeting =
    typeof obj.greeting === 'string' && obj.greeting.trim()
      ? obj.greeting.trim().slice(0, 180)
      : fallback.greeting;

  return {
    id,
    name,
    roleTitle,
    identity,
    personality,
    speakingStyle,
    greeting,
    values: sanitizeStringArray(obj.values, fallback.values),
    hardBoundaries: sanitizeStringArray(obj.hardBoundaries, fallback.hardBoundaries),
    baselineValence: clampBaseline(obj.baselineValence, fallback.baselineValence),
    baselineArousal: clampBaseline(obj.baselineArousal, fallback.baselineArousal),
    isCustom: Boolean(obj.isCustom),
  };
}

export function loadPersonaProfiles(): ChatPersonaProfile[] {
  try {
    const raw = window.localStorage.getItem(PERSONA_PROFILES_STORAGE_KEY);
    if (!raw) {
      // 若首次升级至 v2，平滑迁移用户在 v1 新建的自定义角色，同时启用全新预设形象
      const legacyRaw = window.localStorage.getItem(
        LEGACY_PERSONA_PROFILES_STORAGE_KEY
      );
      if (legacyRaw) {
        const legacyParsed = JSON.parse(legacyRaw);
        if (Array.isArray(legacyParsed)) {
          const customMigrated = legacyParsed
            .filter(
              (item): item is Record<string, unknown> =>
                Boolean(item && typeof item === 'object' && (item as Record<string, unknown>).isCustom)
            )
            .map((item) => sanitizePersonaProfile(item, PRESET_PERSONA_PROFILES[0]))
            .slice(0, 8);
          if (customMigrated.length > 0) {
            return [...PRESET_PERSONA_PROFILES, ...customMigrated];
          }
        }
      }
      return [...PRESET_PERSONA_PROFILES];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [...PRESET_PERSONA_PROFILES];
    }
    const presetById = new Map(PRESET_PERSONA_PROFILES.map((p) => [p.id, p]));
    const sanitized = parsed
      .map((item) => {
        const candidateId =
          item && typeof item === 'object' && typeof (item as Record<string, unknown>).id === 'string'
            ? String((item as Record<string, unknown>).id)
            : '';
        const fallback = presetById.get(candidateId) ?? PRESET_PERSONA_PROFILES[0];
        return sanitizePersonaProfile(item, fallback);
      })
      .slice(0, 12);
    return sanitized.length > 0 ? sanitized : [...PRESET_PERSONA_PROFILES];
  } catch {
    return [...PRESET_PERSONA_PROFILES];
  }
}

export function savePersonaProfiles(profiles: readonly ChatPersonaProfile[]): void {
  try {
    window.localStorage.setItem(
      PERSONA_PROFILES_STORAGE_KEY,
      JSON.stringify(profiles.slice(0, 12))
    );
  } catch {
    // 忽略本地存储配额异常
  }
}

export function loadActivePersonaId(profiles: readonly ChatPersonaProfile[]): string {
  try {
    const stored = window.localStorage.getItem(ACTIVE_PERSONA_STORAGE_KEY);
    if (stored && profiles.some((p) => p.id === stored)) {
      return stored;
    }
  } catch {
    // 忽略受限存储
  }
  return profiles[0]?.id ?? PRESET_PERSONA_PROFILES[0].id;
}

export function saveActivePersonaId(id: string): void {
  try {
    window.localStorage.setItem(ACTIVE_PERSONA_STORAGE_KEY, id);
  } catch {
    // 忽略受限存储
  }
}

export function createCustomPersonaTemplate(index: number): ChatPersonaProfile {
  return {
    id: `persona-custom-${Date.now()}`,
    name: `自定义角色 ${index}`,
    roleTitle: '专属情感对话伙伴',
    identity: '一位长期陪伴用户沟通的对话角色，熟悉对方的表达习惯与日常节奏。',
    personality: '真诚、克制、有分寸感，既能倾听感受也能协助梳理问题。',
    speakingStyle: '自然简洁的口语风格，直白温和，不说教。',
    greeting: '你好，我已经按新的角色设定准备好了，现在想聊点什么？',
    values: ['尊重用户边界', '不臆造现实经历', '安全与倾听优先于角色自述'],
    hardBoundaries: ['严禁声称拥有人类意识', '危机时无条件让位安全响应'],
    baselineValence: 0.15,
    baselineArousal: 0,
    isCustom: true,
  };
}
