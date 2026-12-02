/*
 * Build the core in three tranches and retire a symbol's core after a 250 bp loss.
 * On NVDAX and TSLAX, buy dips below the five-minute median and add on weakness.
 * Trim the sleeve at +30 bp and exit on median recovery, +50 bp, -120 bp, or timeout.
 * Drawdowns from peak equity halve fresh sleeve budgets at 8%, block sleeve buys
 * at 12%, and trigger permanent liquidation of both books at 18%.
 * Each book stores its average entry price as an exact fraction so partial sales preserve it exactly.
 * Order intents with no fill report expire when the bot applies a fill for a later order on the same symbol.
 */
import { BPS, runBars, type Fill, type OrderInput } from './vendor/makefun-bars.ts';

type Tag = 'core' | 'sleeve' | 'sleeve-add';
type Intent = { id: string; tag: Tag; budget: bigint };
type Book = { qty: bigint; numerator: bigint; denominator: bigint };
type Sleeve = Book & { budget: bigint; opened: number; added: boolean; halfExited: boolean };
type History = {
  closes: number[];
  fiveMinute: number[];
  pending: Intent[];
  core: Book;
  stopped: boolean;
  sleeve: Sleeve | undefined;
};

function newBook(): Book {
  return { qty: 0n, numerator: 0n, denominator: 1n };
}

function newHistory(symbol: string): History {
  const sleeve = symbol === 'NVDAX' || symbol === 'TSLAX'
    ? { ...newBook(), budget: 0n, opened: 0, added: false, halfExited: false }
    : undefined;
  return { closes: [], fiveMinute: [], pending: [], core: newBook(), stopped: false, sleeve };
}

function recordFill(state: History, fill: Fill) {
  const index = state.pending.findIndex(intent => intent.id === fill.client_id);
  if (index < 0) return;
  const intent = state.pending[index];
  state.pending.splice(0, index + 1);
  if (fill.status !== 'filled') return;

  const sleeve = state.sleeve;
  const holding = intent.tag === 'core' ? state.core : sleeve!;
  const q = BigInt(fill.qty);
  if (fill.side === 'sell') {
    holding.qty -= q;
    if (sleeve && holding === sleeve && holding.qty > 0n) sleeve.halfExited = true;
    return;
  }

  const price = BigInt(fill.price);
  if (holding.qty === 0n) {
    holding.numerator = price;
    holding.denominator = 1n;
  } else {
    holding.numerator = holding.numerator * holding.qty + price * q * holding.denominator;
    holding.denominator *= holding.qty + q;
  }
  holding.qty += q;
  if (intent.tag === 'sleeve') {
    sleeve!.budget = intent.budget;
    sleeve!.opened = fill.fill_bar;
    sleeve!.added = false;
    sleeve!.halfExited = false;
  } else if (intent.tag === 'sleeve-add') {
    sleeve!.added = true;
  }
}

const symbolBooks = new Map<string, History>();
let initialEquity = 0n;
let peak = 0n;
let liveBatchCount = 0;
let halted = false;

await runBars({
  onHello(state) {
    initialEquity = peak = state.equity;
    for (const { symbol } of state.hello.symbols) symbolBooks.set(symbol, newHistory(symbol));
  },

  onBatch(state, batch) {
    if (state.equity > peak) peak = state.equity;
    const loss = (peak - state.equity) * 100n;
    const drawdownHit = (percent: bigint) => peak > 0n && loss >= peak * percent;
    if (drawdownHit(18n)) halted = true;

    for (const fill of batch.fills) recordFill(symbolBooks.get(fill.symbol)!, fill);
    for (const history of symbolBooks.values()) history.pending.length = 0;

    const medianBySymbol = new Map<string, number>();
    for (const bar of batch.bars) {
      const history = symbolBooks.get(bar.symbol)!;
      const close = Number(bar.c);
      history.closes.push(close);
      if (history.closes.length % 5 !== 0) continue;
      history.fiveMinute.push(close);
      if (!history.sleeve || history.fiveMinute.length < 21) continue;
      const prev = history.fiveMinute.slice(-21, -1).sort((a, b) => a - b);
      medianBySymbol.set(bar.symbol, (prev[9] + prev[10]) / 2);
    }

    const orders: OrderInput[] = [];
    if (state.warmingUp) return orders;
    liveBatchCount += 1;

    const caps = state.hello.caps;
    const limit = Math.min(16, caps.max_orders_per_bar);
    function send(order: OrderInput, tag: Tag, budget = 0n) {
      const id = state.clientId();
      orders.push({ ...order, client_id: id });
      symbolBooks.get(order.symbol)!.pending.push({ id, tag, budget });
    }
    function sell(symbol: string, tag: Tag, qty: bigint) {
      if (qty > 0n && orders.length < limit) {
        send({ symbol, side: 'sell', qty, max_slippage_bps: 100 }, tag);
      }
    }

    for (const [symbol, history] of symbolBooks) {
      const close = state.close(symbol);
      const { core, sleeve } = history;
      if (core.qty !== 0n && close !== null && close * core.denominator * BPS <= core.numerator * 9750n) {
        history.stopped = true;
      }
      if (halted || history.stopped) sell(symbol, 'core', core.qty);
      if (!sleeve || sleeve.qty === 0n) continue;
      if (halted) {
        sell(symbol, 'sleeve', sleeve.qty);
        continue;
      }
      const median = medianBySymbol.get(symbol);
      if (median === undefined || close === null) continue;
      const markedPrice = close * sleeve.denominator * BPS;
      if (
        Number(close) >= median ||
        markedPrice >= sleeve.numerator * 10050n ||
        markedPrice <= sleeve.numerator * 9880n ||
        batch.seq - sleeve.opened >= 300
      ) {
        sell(symbol, 'sleeve', sleeve.qty);
      } else if (
        !sleeve.halfExited &&
        markedPrice >= sleeve.numerator * 10030n
      ) {
        sell(symbol, 'sleeve', sleeve.qty / 2n);
      }
    }
    if (halted) return orders;

    const minimum = BigInt(state.hello.fees.min_notional_quote_units);
    const maxValue = state.equity * BigInt(Math.min(5000, caps.max_weight_bps)) / BPS;
    const reserved = new Map<string, bigint>();
    const open = new Set(state.positions.keys());
    let cash = state.cash;
    function buy(symbol: string, tag: Tag, target: bigint, budget = 0n) {
      if (orders.length >= limit) return;
      if (!open.has(symbol) && open.size >= caps.max_open_positions) return;
      const held = state.value(symbol, state.positions.get(symbol)?.qty ?? 0n);
      const pend = reserved.get(symbol) ?? 0n;
      const room = maxValue - held - pend;
      const size = target < room ? target : room;
      if (size <= 0n || size < minimum || cash < size || state.impactBps(symbol, size) === null) return;
      send({ symbol, side: 'buy', notional_quote_units: size, max_slippage_bps: 100 }, tag, budget);
      reserved.set(symbol, pend + size);
      cash -= size;
      open.add(symbol);
    }

    if (liveBatchCount === 1 || liveBatchCount === 60 || liveBatchCount === 120) {
      for (const [symbol, history] of symbolBooks) {
        if (!history.stopped) buy(symbol, 'core', initialEquity * 6n / 100n);
      }
    }
    if (drawdownHit(12n)) return orders;

    for (const [symbol, history] of symbolBooks) {
      const median = medianBySymbol.get(symbol);
      const sleeve = history.sleeve;
      if (!sleeve || median === undefined) continue;
      const close = state.close(symbol)!;
      if (sleeve.qty === 0n) {
        const budget = state.equity * (drawdownHit(8n) ? 10n : 20n) / 100n;
        const prevClose = history.closes[history.closes.length - 2];
        if (Number(close) * 10000 <= median * 9950 && Number(close) > prevClose && cash >= budget) {
          buy(symbol, 'sleeve', budget * 60n / 100n, budget);
        }
      } else if (!sleeve.added && !history.pending.some(intent => intent.tag === 'sleeve') &&
                 close * sleeve.denominator * BPS <= sleeve.numerator * 9975n &&
                 cash * 10n >= sleeve.budget * 7n) {
        buy(symbol, 'sleeve-add', sleeve.budget * 80n / 100n);
      }
    }
    return orders;
  },
});
