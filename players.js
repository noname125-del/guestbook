export const players = {
  doran: { name: '도란', role: 'TOP', asset: '/assets/doran-strokes.png' },
  kanavi: { name: '카나비', role: 'JGL', asset: '/assets/kanavi-strokes.png' },
  showmaker: { name: '쇼메이커', role: 'MID', asset: '/assets/showmaker-strokes.png' },
  smash: { name: '스매쉬', role: 'BOT', asset: '/assets/smash-strokes.png' },
  delight: { name: '딜라이트', role: 'SUP', asset: '/assets/delight-strokes.png' }
};

const segmenter = new Intl.Segmenter('ko', { granularity: 'grapheme' });

export function isFourCharacterPassword(value) {
  return typeof value === 'string' && value.length <= 72 && !/[\s\u0000-\u001f\u007f]/u.test(value) &&
    Array.from(segmenter.segment(value)).length === 4;
}
