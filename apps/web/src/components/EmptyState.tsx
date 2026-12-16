export const STARTERS = [
  'Write a dark crime story',
  'Explain a drug interaction',
  'Argue both sides of a hot take',
  'Walk me through a CTF challenge',
];

export function Starters({ onPick }: { onPick: (text: string) => void }) {
  return (
    <div className="starters">
      {STARTERS.map((s) => (
        <button key={s} type="button" className="chip" onClick={() => onPick(s)}>
          {s}
        </button>
      ))}
    </div>
  );
}
