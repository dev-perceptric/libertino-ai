import type { Network } from '@libertino/contracts';

type Props = { network: Network; size?: number };

// A network's logo.
// eslint-disable-next-line @next/next/no-img-element -- a small local logo
export const Mark = ({ network, size = 22 }: Props) => <img src={`/logos/${network}.svg`} alt="" width={size} height={size} />;
