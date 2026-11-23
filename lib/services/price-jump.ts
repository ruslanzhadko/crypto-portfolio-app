/**
 * Guards coins without a CoinGecko reference against a false price from the pools. A misreported
 * pool once priced CATE at $204 instead of $0.04 for 1.5 hours and added $282k to a wallet's history.
 * A sharp move is checked against the coin's Gate ticker; it is dropped when Gate still shows the old price.
 * Without a Gate opinion an extreme rise must be backed by the source's own 24h change: MU (a tokenized
 * stock with no Gate ticker) once read $23.6M instead of $630 with a 24h change of +6%.
 */
import { fetchGateTickers } from '@/lib/triggers/prices';

/** A move this many times up or down in one update needs a second opinion. */
const JUMP_RATIO = 3;
/** A rise this many times with no Gate opinion needs the 24h change to back it. */
const EXTREME_RISE = 10;
/** A ticker further than this from both prices is another coin with the same symbol: no opinion. */
const SAME_PRICE_GAP = 0.3;

export interface PriceMove {
  symbol: string;
  previous: number;
  next: number;
  /** 24h change in percent that came with the new price. */
  change24h?: number;
}

const isJump = ({ previous, next }: PriceMove) =>
  previous > 0 && next > 0 && (next / previous >= JUMP_RATIO || previous / next >= JUMP_RATIO);

const near = (a: number, b: number) => Math.abs(a / b - 1) <= SAME_PRICE_GAP;

/**
 * A rise of 10x or more that the 24h change does not explain: a real pump shows in the change
 * (the price 24h ago is within 3x of the stored one); a misreported pool does not. A fall always
 * stands, so a stuck high price can still come back down.
 */
const unbackedRise = ({ previous, next, change24h }: PriceMove) => {
  if (next / previous < EXTREME_RISE) return false;
  const dayAgo = next / (1 + (change24h ?? 0) / 100);
  return !Number.isFinite(dayAgo) || dayAgo <= 0 || dayAgo / previous >= JUMP_RATIO;
};

const pairOf = (symbol: string) => {
  const ticker = symbol.toUpperCase();
  return /^[A-Z0-9]{1,20}$/.test(ticker) ? `${ticker}USDT` : null;
};

/** The moves to drop: Gate shows the old price, or no Gate opinion and the rise is extreme and unbacked. */
export async function falsePriceJumps<T extends PriceMove>(
  moves: T[],
  fetchTickers: (pairs: string[]) => Promise<Map<string, number>> = (pairs) => fetchGateTickers(fetch, pairs),
): Promise<Set<T>> {
  const jumps = moves.filter(isJump);
  const pairs = [...new Set(jumps.flatMap((m) => pairOf(m.symbol) ?? []))];
  const rejected = new Set<T>();
  if (jumps.length === 0) return rejected;
  const tickers =
    pairs.length > 0 ? await fetchTickers(pairs).catch(() => new Map<string, number>()) : new Map<string, number>();
  for (const move of jumps) {
    const pair = pairOf(move.symbol);
    const ticker = pair ? tickers.get(pair) : undefined;
    const sameCoin = ticker !== undefined && (near(ticker, move.previous) || near(ticker, move.next));
    if (sameCoin ? !near(ticker, move.next) : unbackedRise(move)) {
      console.warn(
        `[price-jump] ${move.symbol}: kept ${move.previous}, pools said ${move.next}` +
          (sameCoin ? `, Gate ${ticker}` : `, 24h change ${move.change24h ?? 0}%`),
      );
      rejected.add(move);
    }
  }
  return rejected;
}
