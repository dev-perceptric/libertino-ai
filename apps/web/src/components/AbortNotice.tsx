const COPY = {
  policy: "This reply was removed because it broke Libertino's content rules.",
  self_harm: "This reply was removed. If you're going through something hard, the people below can help.",
} as const;

const PICTURE_COPY = {
  policy: "This picture wasn't made because the request breaks Libertino's content rules. Try describing something else.",
  self_harm: "This picture wasn't made. If you're going through something hard, the people below can help.",
} as const;

export function AbortNotice({ reason, picture = false }: { reason: keyof typeof COPY; picture?: boolean }) {
  return <p className="notice" role="status">{(picture ? PICTURE_COPY : COPY)[reason]}</p>;
}
