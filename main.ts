/*
 * Version 3 buys each symbol's core in three tranches of 6% of starting equity
 * on live batches 1, 60, and 120. A 250 bp loss from average core entry retires it.
 * NVDAX and TSLAX also buy five-minute dips with a one-minute uptick. The
 * first tranche spends 60% of the sleeve budget, and a further 25 bp dip
 * can add 80%. Take half at +30 bp and close at the median or +50 bp,
 * whichever comes first. Stop at -120 bp or after 300 batches.
 * From peak equity, 8% drawdown cuts the entry budget from 20% to 10%,
 * 12% blocks sleeve buys, and 18% liquidates both books permanently.
 */
import { BPS, runBars, type Fill, type OrderInput } from './vendor/makefun-bars.ts';

type Tag = 'core' | 'sleeve' | 'sleeve-add';
interface Intent {
  id: string;
  tag: Tag;
  budget: bigint;
}

function book() {
  // Keep the average as a fraction so partial sales preserve it exactly.
  return { qty: 0n, numerator: 0n, denominator: 1n };
}

function symbolState(symbol: string) {
  return {
    closes: [] as number[],
    fiveMinute: [] as number[],
    pending: [] as Intent[],
    core: book(),
    stopped: false,
    sleeve: symbol === 'NVDAX' || symbol === 'TSLAX' ? {
      ...book(), budget: 0n, opened: 0, added: false, halfExited: false,
    } : undefined,
  };
}

type SymbolState = ReturnType<typeof symbolState>;

function applyFill(history: SymbolState, fill: Fill) {
  const queue = history.pending;
  const index = queue.findIndex(intent => intent.id === fill.client_id);
  if (index < 0) return;
  // Earlier intents without a report expire, including on same-symbol orders.
  const intent = queue.splice(0, index + 1)[index]!;
  if (fill.status !== 'filled') return;

  const sleeve = history.sleeve;
  const holding = intent.tag === 'core' ? history.core : sleeve!;
  const qty = BigInt(fill.qty);
  if (fill.side === 'sell') {
    holding.qty -= qty;
    if (sleeve && holding === sleeve && holding.qty > 0n) sleeve.halfExited = true;
    return;
  }

  if (holding.qty === 0n) {
    holding.numerator = BigInt(fill.price);
    holding.denominator = 1n;
  } else {
    holding.numerator = holding.numerator * holding.qty
      + BigInt(fill.price) * qty * holding.denominator;
    holding.denominator *= holding.qty + qty;
  }
  holding.qty += qty;

  if (intent.tag === 'sleeve') {
    sleeve!.budget = intent.budget;
    sleeve!.opened = fill.fill_bar;
    sleeve!.added = false;
    sleeve!.halfExited = false;
  } else if (intent.tag === 'sleeve-add') {
    sleeve!.added = true;
  }
}

const histories = new Map<string, SymbolState>();
let initialEquity = 0n;
let peak = 0n;
let liveBatch = 0;
let halted = false;

await runBars({
  onHello(state) {
    initialEquity = peak = state.equity;
    for (const { symbol } of state.hello.symbols) histories.set(symbol, symbolState(symbol));
  },

  onBatch(state, batch) {
    if (state.equity > peak) peak = state.equity;
    const loss = (peak - state.equity) * 100n;
    const drawdownAt = (percent: bigint) => peak > 0n && loss >= peak * percent;
    if (drawdownAt(18n)) halted = true;

    for (const fill of batch.fills) applyFill(histories.get(fill.symbol)!, fill);
    for (const history of histories.values()) history.pending.length = 0;

    const medians = new Map<string, number>();
    for (const bar of batch.bars) {
      const history = histories.get(bar.symbol)!;
      const close = Number(bar.c);
      history.closes.push(close);
      if (history.closes.length % 5 !== 0) continue;
      history.fiveMinute.push(close);
      if (!history.sleeve || history.fiveMinute.length < 21) continue;
      const previous = history.fiveMinute.slice(-21, -1).sort((a, b) => a - b);
      medians.set(bar.symbol, (previous[9]! + previous[10]!) / 2);
    }

    const orders: OrderInput[] = [];
    if (state.warmingUp) return orders;
    liveBatch++;

    const caps = state.hello.caps;
    const limit = Math.min(16, caps.max_orders_per_bar);
    function send(order: OrderInput, tag: Tag, budget = 0n) {
      const id = state.clientId();
      orders.push({ ...order, client_id: id });
      histories.get(order.symbol)!.pending.push({ id, tag, budget });
    }
    function sell(symbol: string, tag: 'core' | 'sleeve', qty: bigint) {
      if (qty > 0n && orders.length < limit) {
        send({ symbol, side: 'sell', qty, max_slippage_bps: 100 }, tag);
      }
    }

    for (const [symbol, history] of histories) {
      const close = state.close(symbol);
      const { core, sleeve } = history;
      if (core.qty && close !== null && close * core.denominator * BPS <= core.numerator * 9750n) {
        history.stopped = true;
      }
      if (halted || history.stopped) sell(symbol, 'core', core.qty);
      if (!sleeve || sleeve.qty === 0n) continue;
      if (halted) {
        sell(symbol, 'sleeve', sleeve.qty);
        continue;
      }
      const median = medians.get(symbol);
      if (median === undefined || close === null) continue;
      const marked = close * sleeve.denominator * BPS;
      if (Number(close) >= median || marked >= sleeve.numerator * 10050n
        || marked <= sleeve.numerator * 9880n || batch.seq - sleeve.opened >= 300) {
        sell(symbol, 'sleeve', sleeve.qty);
      } else if (!sleeve.halfExited && marked >= sleeve.numerator * 10030n) {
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
      if (orders.length >= limit || (!open.has(symbol) && open.size >= caps.max_open_positions)) return;
      const held = state.value(symbol, state.positions.get(symbol)?.qty ?? 0n);
      const pending = reserved.get(symbol) ?? 0n;
      const room = maxValue - held - pending;
      const size = target < room ? target : room;
      if (size <= 0n || size < minimum || cash < size || state.impactBps(symbol, size) === null) return;
      send({ symbol, side: 'buy', notional_quote_units: size, max_slippage_bps: 100 }, tag, budget);
      reserved.set(symbol, pending + size);
      cash -= size;
      open.add(symbol);
    }

    if (liveBatch === 1 || liveBatch === 60 || liveBatch === 120) {
      for (const [symbol, history] of histories) {
        if (!history.stopped) buy(symbol, 'core', initialEquity * 6n / 100n);
      }
    }
    if (drawdownAt(12n)) return orders;

    for (const [symbol, history] of histories) {
      const median = medians.get(symbol);
      const sleeve = history.sleeve;
      if (!sleeve || median === undefined) continue;
      const close = state.close(symbol)!;
      if (sleeve.qty === 0n) {
        const budget = state.equity * (drawdownAt(8n) ? 10n : 20n) / 100n;
        const previous = history.closes[history.closes.length - 2]!;
        if (Number(close) * 10000 <= median * 9950 && Number(close) > previous && cash >= budget) {
          buy(symbol, 'sleeve', budget * 60n / 100n, budget);
        }
      } else if (!sleeve.added && !history.pending.some(intent => intent.tag === 'sleeve')
        && close * sleeve.denominator * BPS <= sleeve.numerator * 9975n
        && cash * 10n >= sleeve.budget * 7n) {
        buy(symbol, 'sleeve-add', sleeve.budget * 80n / 100n);
      }
    }
    return orders;
  },
});
