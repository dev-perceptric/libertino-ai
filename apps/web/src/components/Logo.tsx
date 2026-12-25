import { Pixel } from './Pixel';

const TORCH_SIZE = 24;

type LogoProps = { className?: string };

// The Libertino logo: the torch and the name, the same as on the homepage.
export const Logo = ({ className }: LogoProps) => (
  <span className={`lb-logo ${className ?? ''}`.trim()} aria-label="Libertino" role="img">
    <Pixel name="mark" size={TORCH_SIZE} className="lb-logo-mark" />
    <span className="lb-wordmark" aria-hidden="true">Libertino</span>
  </span>
);
