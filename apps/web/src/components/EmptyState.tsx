import { Pixel } from './Pixel';

const STARTERS = [
  { icon: 'pen', text: 'Help me start a short story' },
  { icon: 'heart', text: 'Explain a test result in plain words' },
  { icon: 'scales', text: 'Show me both sides of a debate' },
  { icon: 'code', text: 'Help me build a small website' },
];

const SCENE_SIZE = 48;

export function Welcome() {
  return (
    <div className="welcome">
      <Pixel name="balloon" size={SCENE_SIZE} className="welcome-balloon" />
      <h1 className="empty-title">What would you like to talk about?</h1>
    </div>
  );
}

export function Starters({ onPick }: { onPick: (text: string) => void }) {
  return (
    <div className="starters">
      {STARTERS.map((s) => (
        <button key={s.text} type="button" className="chip" onClick={() => onPick(s.text)}>
          <Pixel name={s.icon} />
          {s.text}
        </button>
      ))}
    </div>
  );
}
