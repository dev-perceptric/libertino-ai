'use client';
import { IMAGE_LIMITS, IMAGE_MODEL_IDS, IMAGE_MODELS, IMAGE_SIZE_IDS, IMAGE_SIZES } from '@libertino/contracts';
import { Check, ChevronDown } from 'lucide-react';
import { usePopover } from '@/hooks/usePopover';
import type { PictureChoice } from '@/lib/chatSession';

type Option<T extends string> = { id: T; name: string; hint: string; pro: boolean };

type MenuProps<T extends string> = {
  label: string;
  value: T;
  options: Option<T>[];
  onPick: (id: T) => void;
  isPro: boolean;
  onPro: () => void;
};

function ChoiceMenu<T extends string>({ label, value, options, onPick, isPro, onPro }: MenuProps<T>) {
  const { open, setOpen, toggle, ref } = usePopover<HTMLDivElement>();
  const current = options.find((o) => o.id === value) ?? options[0];
  const free = options.filter((o) => !o.pro);
  const pro = options.filter((o) => o.pro);
  const item = (o: Option<T>) => (
    <button
      key={o.id}
      type="button"
      role="menuitemradio"
      aria-checked={o.id === value}
      className="menu-item model-option"
      onClick={() => {
        setOpen(false);
        if (o.pro && !isPro) onPro();
        else onPick(o.id);
      }}
    >
      <span className="model-option-name">
        {o.name}
        {o.pro ? <span className="pro-badge">Pro</span> : null}
        {o.id === value ? <Check size={16} className="model-check" aria-hidden /> : null}
      </span>
      <span className="model-option-hint">{o.hint}</span>
    </button>
  );
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      {open ? (
        <div className="menu model-menu" role="menu" aria-label={label}>
          <p className="model-group">Free</p>
          {free.map(item)}
          {pro.length ? <p className="model-group">Pro</p> : null}
          {pro.map(item)}
        </div>
      ) : null}
      <button type="button" className="model-pill" aria-haspopup="menu" aria-expanded={open} aria-label={`${label}: ${current.name}`} onClick={toggle}>
        {current.name}
        <ChevronDown size={16} aria-hidden />
      </button>
    </div>
  );
}

const MODEL_OPTIONS = IMAGE_MODEL_IDS.map((id) => ({ id, name: IMAGE_MODELS[id].label, hint: IMAGE_MODELS[id].hint, pro: IMAGE_MODELS[id].pro }));
const SIZE_OPTIONS = IMAGE_SIZE_IDS.map((id) => ({
  id,
  name: IMAGE_SIZES[id].label,
  hint: `${IMAGE_SIZES[id].width} × ${IMAGE_SIZES[id].height}`,
  pro: !IMAGE_LIMITS.free.sizes.includes(id),
}));

type Props = { choice: PictureChoice; onChoice: (choice: PictureChoice) => void; isPro: boolean; onPro: () => void };

export function PictureControls({ choice, onChoice, isPro, onPro }: Props) {
  return (
    <>
      <ChoiceMenu label="Picture model" value={choice.model} options={MODEL_OPTIONS} onPick={(model) => onChoice({ ...choice, model })} isPro={isPro} onPro={onPro} />
      <ChoiceMenu label="Picture size" value={choice.size} options={SIZE_OPTIONS} onPick={(size) => onChoice({ ...choice, size })} isPro={isPro} onPro={onPro} />
    </>
  );
}
