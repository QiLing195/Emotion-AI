import React, { useState } from 'react';
import idolQingwei from '../../../assets/images/idol_qingwei_1796055398263.jpg';
import idolLinyan from '../../../assets/images/idol_linyan_1796055400620.jpg';
import idolSuhe from '../../../assets/images/idol_suhe_1796055399825.jpg';
import idolAche from '../../../assets/images/idol_ache_1796055401752.jpg';
import bannerDaoSanctuary from '../../../assets/images/banner_dao_sanctuary_1795966603275.jpg';
import bannerDateEvening from '../../../assets/images/banner_date_evening_1795970436422.jpg';
import type { AffinityStageId } from './affinityTheme';

export const SANCTUARY_MORNING_BANNER_SRC = bannerDaoSanctuary;
export const DATE_EVENING_BANNER_SRC = bannerDateEvening;

const PERSONA_AVATAR_MAP: Record<string, string> = {
  'persona-qingwei': idolQingwei,
  'persona-linyan': idolLinyan,
  'persona-suhe': idolSuhe,
  'persona-ache': idolAche,
};

const PERSONA_STAGE_SCENE_MAP: Record<
  string,
  Record<AffinityStageId, string>
> = {
  'persona-qingwei': {
    acquaintance: '汉南洞临窗咖啡馆 · 晨光初识',
    familiar: '午后钢琴练习室 · 暖阳闲谈',
    flutter: '街角手冲咖啡座 · 暮色微醺',
    candlelight: '南山夜色露台 · 烛光对坐',
  },
  'persona-linyan': {
    acquaintance: '安静休息室 · 沉稳初见',
    familiar: '木质书吧 · 午后小叙',
    flutter: '高层景观酒廊 · 晚风落日',
    candlelight: '城市天际清吧 · 烛光私语',
  },
  'persona-suhe': {
    acquaintance: '精品花艺咖啡馆 · 清甜初遇',
    familiar: '窗边暖阳茶座 · 慢煮时光',
    flutter: '林荫小酒馆 · 暮霞温柔',
    candlelight: '微光烛台餐桌 · 轻声相守',
  },
  'persona-ache': {
    acquaintance: '明媚天台咖啡角 · 轻松初遇',
    familiar: '创意音乐空间 · 畅谈午后',
    flutter: '落日高空露台 · 晚霞微光',
    candlelight: '露台花园 · 城市星火',
  },
};

const LIGHT_FALLBACK_TONES: Record<string, string> = {
  'persona-qingwei': 'from-[#DCE7E1] to-[#C8D9D0] text-[#224238]',
  'persona-linyan': 'from-[#E5DDD2] to-[#D4C8B8] text-[#3B332B]',
  'persona-suhe': 'from-[#EFE1D8] to-[#E2CBBF] text-[#6B3E2E]',
  'persona-ache': 'from-[#EFE0E3] to-[#DFC7CD] text-[#6D2E3F]',
};

const DARK_FALLBACK_TONES: Record<string, string> = {
  'persona-qingwei': 'from-[#3B2A30] to-[#241A1F] text-[#E6C7A3]',
  'persona-linyan': 'from-[#2F252B] to-[#1D161A] text-[#DFC4A6]',
  'persona-suhe': 'from-[#472934] to-[#27181E] text-[#F2D6B8]',
  'persona-ache': 'from-[#4D2432] to-[#29151C] text-[#F2D1B3]',
};

export function getPersonaAvatarSrc(personaId: string): string | null {
  return PERSONA_AVATAR_MAP[personaId] ?? null;
}

export function getPersonaSceneForStage(
  personaId: string,
  stageId: AffinityStageId
): string {
  const byStage = PERSONA_STAGE_SCENE_MAP[personaId];
  if (byStage) return byStage[stageId];
  switch (stageId) {
    case 'acquaintance':
      return '清雅茶室 · 静心初识';
    case 'familiar':
      return '午后窗边 · 渐生默契';
    case 'flutter':
      return '暮色微光 · 心动片刻';
    case 'candlelight':
      return '烛光私语 · 专属相守';
  }
}

export function getBannerSrcForKind(kind: 'sanctuary' | 'evening'): string {
  return kind === 'evening' ? DATE_EVENING_BANNER_SRC : SANCTUARY_MORNING_BANNER_SRC;
}

interface PersonaAvatarProps {
  personaId: string;
  name: string;
  className?: string;
  roundedClassName?: string;
  imageFilterClassName?: string;
  isDarkTheme?: boolean;
}

export const PersonaAvatar: React.FC<PersonaAvatarProps> = ({
  personaId,
  name,
  className = 'w-10 h-10',
  roundedClassName = 'rounded-full',
  imageFilterClassName = '',
  isDarkTheme = false,
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const src = getPersonaAvatarSrc(personaId);
  const fallbackMap = isDarkTheme ? DARK_FALLBACK_TONES : LIGHT_FALLBACK_TONES;
  const tone =
    fallbackMap[personaId] ??
    (isDarkTheme
      ? 'from-[#3D2730] to-[#23171C] text-[#E5C6A4]'
      : 'from-[#E5DDD0] to-[#D4C9B8] text-[#3A342C]');
  const initial = (name.trim().charAt(0) || '道').toUpperCase();

  if (!src || imgFailed) {
    return (
      <div
        className={`${className} ${roundedClassName} bg-gradient-to-br ${tone} flex items-center justify-center font-serif font-semibold select-none shrink-0`}
        aria-label={`${name} 肖像`}
      >
        {initial}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={`${name} 伴侣肖像`}
      referrerPolicy="no-referrer"
      onError={() => setImgFailed(true)}
      className={`${className} ${roundedClassName} ${imageFilterClassName} object-cover object-top shrink-0 transition-[filter] duration-500 ${
        isDarkTheme ? 'bg-[#241B1F]' : 'bg-[#EDE6DA]'
      }`}
    />
  );
};
