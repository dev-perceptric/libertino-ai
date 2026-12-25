// The Libertino logo: the Spark mark (eight rays, one pink ray reaching further) and the lowercase name.
const INK_RAYS =
  'M40 32L52 32 M32 24L32 12 M26.34 26.34L17.86 17.86 M24 32L12 32 M26.34 37.66L17.86 46.14 M32 40L32 52 M37.66 37.66L46.14 46.14';
const LONG_RAY = 'M37.66 26.34L50.38 13.62';
const STROKE = 4;
const DEFAULT_SIZE = 28;

type SparkMarkProps = { size?: number; className?: string };

export const SparkMark = ({ size = DEFAULT_SIZE, className }: SparkMarkProps) => (
  <svg className={className} width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
    <g fill="none" strokeWidth={STROKE} strokeLinecap="round">
      <path d={INK_RAYS} stroke="currentColor" />
      <path d={LONG_RAY} stroke="var(--lb-pink)" />
    </g>
  </svg>
);

type LogoProps = { className?: string };

export const Logo = ({ className }: LogoProps) => (
  <span className={`lb-logo ${className ?? ''}`.trim()} aria-label="Libertino" role="img">
    <SparkMark className="lb-logo-mark" />
    <span className="lb-wordmark" aria-hidden="true">libertino</span>
  </span>
);
