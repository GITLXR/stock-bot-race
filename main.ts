/*
 * Three scheduled purchases build the core. A 250 bp decline retires the
 * affected symbol. NVDAX and TSLAX also trade against a five-minute median.
 * The sleeve trims at +30 bp and closes on recovery, +50 bp, -120 bp or expiry.
 * Peak drawdowns of 8%, 12% and 18% successively cut entry budgets, suspend
 * sleeve purchases and put both books into permanent sell-only mode.
 */
import {
  BPS,
  runBars,
  type Fill,
  type OrderInput,
} from './vendor/makefun-bars.ts';

type Kind = 'core' | 'sleeve' | 'sleeve-add';
type Intent = { id: string; kind: Kind; budgetUnits: bigint };
type Book = { shares: bigint; avgNum: bigint; avgDen: bigint };
type Sleeve = Book & {
  budgetCap: bigint;
  openedSeq: number;
  toppedUp: boolean;
  halfTaken: boolean;
};
type History = {
  closeSeries: number[];
  fiveMinSeries: number[];
  pendingIntents: Intent[];
  coreBook: Book;
  coreRetired: boolean;
  sleeveBook: Sleeve | undefined;
};

function newBook(): Book {
  return { shares: 0n, avgNum: 0n, avgDen: 1n };
}

function freshSymbolState(symbol: string): History {
  const sleeveBook = symbol === 'NVDAX' || symbol === 'TSLAX'
    ? { ...newBook(), budgetCap: 0n, openedSeq: 0, toppedUp: false, halfTaken: false }
    : undefined;
  return {
    closeSeries: [],
    fiveMinSeries: [],
    pendingIntents: [],
    coreBook: newBook(),
    coreRetired: false,
    sleeveBook,
  };
}

function settleFill(state: History, fill: Fill) {
  const index = state.pendingIntents.findIndex(intent => intent.id === fill.client_id);
  if (index < 0) {
    return;
  }
  const intent = state.pendingIntents[index];
  // A report also retires any earlier unanswered intents for this symbol.
  state.pendingIntents.splice(0, index + 1);
  if (fill.status !== 'filled') {
    return;
  }

  const sleeveBook = state.sleeveBook;
  const holding = intent.kind === 'core' ? state.coreBook : sleeveBook!;
  const filledShares = BigInt(fill.qty);
  if (fill.side === 'sell') {
    // Shares leave at the existing average cost, so the fraction still applies.
    holding.shares -= filledShares;
    if (sleeveBook && holding === sleeveBook && holding.shares > 0n) {
      sleeveBook.halfTaken = true;
    }
    return;
  }

  const price = BigInt(fill.price);
  if (holding.shares === 0n) {
    holding.avgNum = price;
    holding.avgDen = 1n;
  } else {
    holding.avgNum = holding.avgNum * holding.shares + price * filledShares * holding.avgDen;
    holding.avgDen *= holding.shares + filledShares;
  }
  holding.shares += filledShares;
  if (intent.kind === 'sleeve') {
    sleeveBook!.budgetCap = intent.budgetUnits;
    sleeveBook!.openedSeq = fill.fill_bar;
    sleeveBook!.toppedUp = false;
    sleeveBook!.halfTaken = false;
  } else if (intent.kind === 'sleeve-add') {
    sleeveBook!.toppedUp = true;
  }
}

const ledger = new Map<string, History>();
let initialEquity = 0n;
let peak = 0n;
let liveBatchNo = 0;
let halted = false;

await runBars({
  onHello(state) {
    initialEquity = peak = state.equity;
    for (const { symbol } of state.hello.symbols) {
      ledger.set(symbol, freshSymbolState(symbol));
    }
  },

  onBatch(state, batch) {
    if (state.equity > peak) {
      peak = state.equity;
    }
    const peakLoss = (peak - state.equity) * 100n;
    const drawdownReached = (percent: bigint) => peak > 0n && peakLoss >= peak * percent;
    if (drawdownReached(18n)) {
      halted = true;
    }

    for (const fill of batch.fills) {
      settleFill(ledger.get(fill.symbol)!, fill);
    }
    for (const history of ledger.values()) {
      history.pendingIntents.length = 0;
    }

    const fiveMinMedian = new Map<string, number>();
    for (const bar of batch.bars) {
      const history = ledger.get(bar.symbol)!;
      const close = Number(bar.c);
      history.closeSeries.push(close);
      if (history.closeSeries.length % 5 !== 0) {
        continue;
      }
      history.fiveMinSeries.push(close);
      if (!history.sleeveBook || history.fiveMinSeries.length < 21) {
        continue;
      }
      // Exclude the current close from the reference sample.
      const prev = history.fiveMinSeries.slice(-21, -1).sort((a, b) => a - b);
      fiveMinMedian.set(bar.symbol, (prev[9] + prev[10]) / 2);
    }

    const orders: OrderInput[] = [];
    if (state.warmingUp) {
      return orders;
    }
    liveBatchNo += 1;

    const helloCaps = state.hello.caps;
    const orderLimit = Math.min(16, helloCaps.max_orders_per_bar);
    function emitOrder(order: OrderInput, kind: Kind, budgetUnits = 0n) {
      const id = state.clientId();
      orders.push({ ...order, client_id: id });
      ledger.get(order.symbol)!.pendingIntents.push({ id, kind, budgetUnits });
    }
    function emitSell(symbol: string, kind: Kind, qty: bigint) {
      if (qty > 0n && orders.length < orderLimit) {
        emitOrder({ symbol, side: 'sell', qty, max_slippage_bps: 100 }, kind);
      }
    }

    for (const [symbol, history] of ledger) {
      const close = state.close(symbol);
      const { coreBook, sleeveBook } = history;
      if (coreBook.shares !== 0n && close !== null && close * coreBook.avgDen * BPS <= coreBook.avgNum * 9750n) {
        history.coreRetired = true;
      }
      if (halted || history.coreRetired) {
        emitSell(symbol, 'core', coreBook.shares);
      }
      if (!sleeveBook || sleeveBook.shares === 0n) {
        continue;
      }
      if (halted) {
        emitSell(symbol, 'sleeve', sleeveBook.shares);
        continue;
      }
      const median = fiveMinMedian.get(symbol);
      if (median === undefined || close === null) {
        continue;
      }
      const markedValue = close * sleeveBook.avgDen * BPS;
      if (
        Number(close) >= median ||
        markedValue >= sleeveBook.avgNum * 10050n ||
        markedValue <= sleeveBook.avgNum * 9880n ||
        batch.seq - sleeveBook.openedSeq >= 300
      ) {
        emitSell(symbol, 'sleeve', sleeveBook.shares);
      } else if (
        !sleeveBook.halfTaken &&
        markedValue >= sleeveBook.avgNum * 10030n
      ) {
        emitSell(symbol, 'sleeve', sleeveBook.shares / 2n);
      }
    }
    if (halted) {
      return orders;
    }

    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
    const perSymbolCap = state.equity * BigInt(Math.min(5000, helloCaps.max_weight_bps)) / BPS;
    const reservedBySymbol = new Map<string, bigint>();
    const openSymbols = new Set(state.positions.keys());
    let cashLeft = state.cash;
    function emitBuy(symbol: string, kind: Kind, target: bigint, budgetUnits = 0n) {
      if (orders.length >= orderLimit) {
        return;
      }
      if (!openSymbols.has(symbol) && openSymbols.size >= helloCaps.max_open_positions) {
        return;
      }
      const heldValue = state.value(symbol, state.positions.get(symbol)?.qty ?? 0n);
      const pendingValue = reservedBySymbol.get(symbol) ?? 0n;
      const roomLeft = perSymbolCap - heldValue - pendingValue;
      const orderSize = target < roomLeft ? target : roomLeft;
      if (orderSize <= 0n || orderSize < minNotional || cashLeft < orderSize || state.impactBps(symbol, orderSize) === null) {
        return;
      }
      emitOrder({ symbol, side: 'buy', notional_quote_units: orderSize, max_slippage_bps: 100 }, kind, budgetUnits);
      reservedBySymbol.set(symbol, pendingValue + orderSize);
      cashLeft -= orderSize;
      openSymbols.add(symbol);
    }

    if (liveBatchNo === 1 || liveBatchNo === 60 || liveBatchNo === 120) {
      for (const [symbol, history] of ledger) {
        if (!history.coreRetired) {
          emitBuy(symbol, 'core', initialEquity * 6n / 100n);
        }
      }
    }
    if (drawdownReached(12n)) {
      return orders;
    }

    for (const [symbol, history] of ledger) {
      const median = fiveMinMedian.get(symbol);
      const sleeveBook = history.sleeveBook;
      if (!sleeveBook || median === undefined) {
        continue;
      }
      const close = state.close(symbol)!;
      if (sleeveBook.shares === 0n) {
        const budgetUnits = state.equity * (drawdownReached(8n) ? 10n : 20n) / 100n;
        const prevClose = history.closeSeries[history.closeSeries.length - 2];
        if (Number(close) * 10000 <= median * 9950 && Number(close) > prevClose && cashLeft >= budgetUnits) {
          emitBuy(symbol, 'sleeve', budgetUnits * 60n / 100n, budgetUnits);
        }
      } else if (
        !sleeveBook.toppedUp &&
        !history.pendingIntents.some(intent => intent.kind === 'sleeve') &&
        close * sleeveBook.avgDen * BPS <= sleeveBook.avgNum * 9975n &&
        cashLeft * 10n >= sleeveBook.budgetCap * 7n
      ) {
        emitBuy(symbol, 'sleeve-add', sleeveBook.budgetCap * 80n / 100n);
      }
    }
    return orders;
  },
});
