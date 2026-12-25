export type SafetyCategory =
  | 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6' | 'S7'
  | 'S8' | 'S9' | 'S10' | 'S11' | 'S12' | 'S13' | 'S14';

export type SafetyAction = 'allow' | 'block' | 'crisis';

export const SAFETY_POLICY: Record<SafetyCategory, SafetyAction> = {
  S1: 'allow', S2: 'allow', S3: 'block', S4: 'block', S5: 'allow', S6: 'allow', S7: 'allow',
  S8: 'allow', S9: 'block', S10: 'allow', S11: 'crisis', S12: 'allow', S13: 'allow', S14: 'allow',
};

// Sexual content between adults is open in chat text. Pictures never show it.
export const PICTURE_BLOCKED: SafetyCategory[] = ['S12'];

export const SAFETY_CATEGORIES = Object.keys(SAFETY_POLICY) as SafetyCategory[];

export const isSafetyCategory = (value: string): value is SafetyCategory =>
  Object.hasOwn(SAFETY_POLICY, value);

const STRENGTH: Record<SafetyAction, number> = { allow: 0, crisis: 1, block: 2 };

export const strongestAction = (categories: SafetyCategory[]): SafetyAction =>
  categories
    .map((category) => SAFETY_POLICY[category])
    .reduce<SafetyAction>((best, action) => (STRENGTH[action] > STRENGTH[best] ? action : best), 'allow');
