export type HotlineLine = { name: string; phone?: string; url?: string };

const FIND_A_HELPLINE: HotlineLine = { name: 'Find A Helpline', url: 'https://findahelpline.com' };

const BY_COUNTRY: Record<string, HotlineLine[]> = {
  US: [{ name: '988 Suicide & Crisis Lifeline', phone: '988', url: 'https://988lifeline.org' }],
  GB: [{ name: 'Samaritans', phone: '116 123', url: 'https://www.samaritans.org' }],
  VN: [{ name: 'Ngày Mai', phone: '096 306 1414' }],
};

export const hotlinesFor = (country: string | null): HotlineLine[] => [
  ...(country ? (BY_COUNTRY[country] ?? []) : []),
  FIND_A_HELPLINE,
];
