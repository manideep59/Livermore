
import type { StockId } from '../market/candles';
import type {
  Order,
  OrderSide,
  OrderType,
  TradeFill,
} from './orders';
import {
  getAvailableCash,
  reserveCash,
  releaseReservedCash,
  spendReservedCash,
  creditCash,
  type Wallet,
} from './wallet';
import {
  applyTradeFill,
  type Portfolio,
} from './portfolio';

export interface ExecutionRequest {
  stockId: StockId;
  side: OrderSide;
  type: OrderType;
  quantity: number;
  limitPricePaise?: number;
}

export interface ExecutionQuote {
  stockId: StockId;
  pricePaise: number;
  maxBuyPricePaise?: number;
}

export interface TradingAccount {
  wallet: Wallet;
  portfolio: Portfolio;
  orders: Order[];
  reservedCashByOrder: Record<string, number>;
  reservedSharesByOrder: Record<string, number>;
  ledger: TradeFill[];
  settledOrderIds: string[];
}

export interface ExecutionResult {
  account: TradingAccount;
  fills: TradeFill[];
  rejectedOrderIds: string[];
}

function keyOf(stockId: StockId): string {
  return String(stockId);
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive safe integer`);
  }
}

function assertPrice(pricePaise: number): void {
  assertPositiveInteger(pricePaise, 'Price');
}

export function createTradingAccount(
  wallet: Wallet,
  portfolio: Portfolio,
): TradingAccount {
  return {
    wallet,
    portfolio,
    orders: [],
    reservedCashByOrder: {},
    reservedSharesByOrder: {},
    ledger: [],
    settledOrderIds: [],
  };
}

function getReservedShares(
  account: TradingAccount,
  stockId: StockId,
): number {
  return account.orders.reduce((total, order) => {
    if (
      order.stockId === stockId &&
      order.side === 'sell' &&
      order.status === 'pending'
    ) {
      return total + (account.reservedSharesByOrder[order.id] ?? 0);
    }

    return total;
  }, 0);
}

function getOwnedShares(
  portfolio: Portfolio,
  stockId: StockId,
): number {
  return portfolio.holdings[keyOf(stockId)]?.quantity ?? 0;
}

export function placeTradingOrder(
  account: TradingAccount,
  request: ExecutionRequest,
  currentQuote: ExecutionQuote,
  tick: number,
  orderId: string,
): TradingAccount {
  if (!orderId.trim()) {
    throw new Error('Order ID is required');
  }

  if (account.orders.some((order) => order.id === orderId)) {
    throw new Error('Order ID already exists');
  }

  if (request.stockId !== currentQuote.stockId) {
    throw new Error('Quote does not match the requested stock');
  }

  assertPositiveInteger(request.quantity, 'Quantity');
  assertPrice(currentQuote.pricePaise);
  if (currentQuote.maxBuyPricePaise !== undefined) {
  assertPrice(currentQuote.maxBuyPricePaise);

  if (currentQuote.maxBuyPricePaise < currentQuote.pricePaise) {
    throw new Error('Maximum BUY price cannot be below the current price');
  }
}

  if (!Number.isSafeInteger(tick) || tick < 0) {
    throw new Error('Invalid order tick');
  }

  if (request.type === 'limit') {
    if (request.limitPricePaise === undefined) {
      throw new Error('Limit orders require a limit price');
    }

    assertPrice(request.limitPricePaise);
  }

  if (request.type === 'market' && request.limitPricePaise !== undefined) {
    throw new Error('Market orders cannot have a limit price');
  }

  let nextWallet = account.wallet;
  const nextReservedCash = { ...account.reservedCashByOrder };
  const nextReservedShares = { ...account.reservedSharesByOrder };

  if (request.side === 'buy') {
    const reservationPrice =
     request.type === 'limit'
    ? request.limitPricePaise!
    : currentQuote.maxBuyPricePaise ?? currentQuote.pricePaise;

    const reservation = reservationPrice * request.quantity;

    if (!Number.isSafeInteger(reservation)) {
      throw new Error('Order value exceeds the safe integer range');
    }

    if (getAvailableCash(nextWallet) < reservation) {
      throw new Error('Insufficient available cash');
    }

    nextWallet = reserveCash(nextWallet, reservation);
    nextReservedCash[orderId] = reservation;
  } else {
    const owned = getOwnedShares(account.portfolio, request.stockId);
    const alreadyReserved = getReservedShares(account, request.stockId);
    const availableShares = owned - alreadyReserved;

    if (availableShares < request.quantity) {
      throw new Error('Insufficient available shares');
    }

    nextReservedShares[orderId] = request.quantity;
  }

  const order: Order = {
    id: orderId,
    stockId: request.stockId,
    side: request.side,
    type: request.type,
    quantity: request.quantity,
    ...(request.limitPricePaise !== undefined
      ? { limitPricePaise: request.limitPricePaise }
      : {}),
    createdAt: tick,
    status: 'pending',
  };

  return {
    ...account,
    wallet: nextWallet,
    orders: [...account.orders, order],
    reservedCashByOrder: nextReservedCash,
    reservedSharesByOrder: nextReservedShares,
  };
}

export function cancelTradingOrder(
  account: TradingAccount,
  orderId: string,
): TradingAccount {
  const order = account.orders.find((item) => item.id === orderId);

  if (!order) {
    throw new Error('Order not found');
  }

  if (order.status !== 'pending') {
    throw new Error('Only pending orders can be cancelled');
  }

  let nextWallet = account.wallet;
  const nextReservedCash = { ...account.reservedCashByOrder };
  const nextReservedShares = { ...account.reservedSharesByOrder };

  const reservedCash = nextReservedCash[orderId] ?? 0;

  if (reservedCash > 0) {
    nextWallet = releaseReservedCash(nextWallet, reservedCash);
    delete nextReservedCash[orderId];
  }

  delete nextReservedShares[orderId];

  return {
    ...account,
    wallet: nextWallet,
    orders: account.orders.map((item) =>
      item.id === orderId
        ? { ...item, status: 'cancelled' as const }
        : item,
    ),
    reservedCashByOrder: nextReservedCash,
    reservedSharesByOrder: nextReservedShares,
  };
}

function canExecute(order: Order, pricePaise: number): boolean {
  if (order.type === 'market') {
    return true;
  }

  if (order.limitPricePaise === undefined) {
    return false;
  }

  if (order.side === 'buy') {
    return pricePaise <= order.limitPricePaise;
  }

  return pricePaise >= order.limitPricePaise;
}

export function processTradingOrders(
  account: TradingAccount,
  quotes: ExecutionQuote[],
  tick: number,
): ExecutionResult {
  const quoteMap = new Map(
    quotes.map((quote) => [keyOf(quote.stockId), quote]),
  );

  let nextAccount = account;
  const fills: TradeFill[] = [];
  const rejectedOrderIds: string[] = [];

  for (const order of account.orders) {
    if (order.status !== 'pending' || tick < order.createdAt) {
      continue;
    }

    const quote = quoteMap.get(keyOf(order.stockId));

    if (!quote) {
      continue;
    }

    assertPrice(quote.pricePaise);

    if (!canExecute(order, quote.pricePaise)) {
      continue;
    }

    const notionalPaise = quote.pricePaise * order.quantity;

    if (!Number.isSafeInteger(notionalPaise)) {
      throw new Error('Trade value exceeds the safe integer range');
    }

    if (order.side === 'buy') {
      const reserved = nextAccount.reservedCashByOrder[order.id] ?? 0;

      // The market price may have risen above the reserved amount.
      // Reject the order rather than allowing a negative cash balance.
      if (notionalPaise > reserved) {
        nextAccount = cancelTradingOrder(nextAccount, order.id);
        rejectedOrderIds.push(order.id);
        continue;
      }
    } else {
      const reserved = nextAccount.reservedSharesByOrder[order.id] ?? 0;

      if (reserved < order.quantity) {
        nextAccount = cancelTradingOrder(nextAccount, order.id);
        rejectedOrderIds.push(order.id);
        continue;
      }
    }

    const fill = {
    id: `${order.id}:fill`,
    orderId: order.id,
    stockId: order.stockId,
    side: order.side,
    quantity: order.quantity,
    pricePaise: quote.pricePaise,
    notionalPaise,
    executedAt: tick,
    } as TradeFill;

    let nextWallet = nextAccount.wallet;
    let nextPortfolio = nextAccount.portfolio;

    if (order.side === 'buy') {
      const reserved = nextAccount.reservedCashByOrder[order.id] ?? 0;
      const unusedReservation = reserved - notionalPaise;

      if (unusedReservation > 0) {
        nextWallet = releaseReservedCash(nextWallet, unusedReservation);
      }

      nextWallet = spendReservedCash(nextWallet, notionalPaise);
    } else {
      nextWallet = creditCash(nextWallet, notionalPaise);
    }

    nextPortfolio = applyTradeFill(nextPortfolio, fill);

    const nextReservedCash = { ...nextAccount.reservedCashByOrder };
    const nextReservedShares = { ...nextAccount.reservedSharesByOrder };

    delete nextReservedCash[order.id];
    delete nextReservedShares[order.id];

    nextAccount = {
      ...nextAccount,
      wallet: nextWallet,
      portfolio: nextPortfolio,
      orders: nextAccount.orders.map((item) =>
        item.id === order.id
          ? {
              ...item,
              status: 'filled' as const,
              filledAt: tick,
              fillPricePaise: quote.pricePaise,
            }
          : item,
      ),
      reservedCashByOrder: nextReservedCash,
      reservedSharesByOrder: nextReservedShares,
      ledger: [...nextAccount.ledger, fill],
      settledOrderIds: [...nextAccount.settledOrderIds, order.id],
    };

    fills.push(fill);
  }

  return {
    account: nextAccount,
    fills,
    rejectedOrderIds,
  };
}
