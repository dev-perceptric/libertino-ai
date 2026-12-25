// How freely a chat model picks its next word. At the provider's default, GLM 5.3 Flash slipped Chinese and Russian into
// most Vietnamese replies; with these numbers it stopped (infra/checks/languages.mjs measures it).
export const CHAT_SAMPLING = { temperature: 0.6, top_p: 0.9 };
