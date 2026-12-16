const COPY = {
  policy: "This reply was removed because it broke Libertino's content rules.",
  self_harm: "This reply was removed. If you're going through something hard, the people below can help.",
} as const;

export function AbortNotice({ reason }: { reason: keyof typeof COPY }) {
  return <p className="notice" role="status">{COPY[reason]}</p>;
}
