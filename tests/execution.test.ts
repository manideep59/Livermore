
import { describe, expect, it } from 'vitest';
import { createWallet } from '../src/engine/trading/wallet';
import { createPortfolio } from '../src/engine/trading/portfolio';
import {
  createTradingAccount,
  placeTradingOrder,
  cancelTradingOrder,
  processTradingOrders,
} from '../src/engine/trading/execution';

function makeAccount() {
  const wallet = createWallet('beginner');
  const portfolio = createPortfolio();

  return createTradingAccount(wallet, portfolio);
}

const quote = {
  stockId: 1,
  pricePaise: 10_000,
};

describe('Trading execution and settlement', () => {
  it('reserves cash when placing a BUY order', () => {
    const account = placeTradingOrder(
      makeAccount(),
      {
        stockId: 1,
        side: 'buy',
        type: 'market',
        quantity: 2,
      },
      quote,
      100,
      'order-1',
    );

    expect(account.wallet.reservedCashPaise).toBe(20_000);
    expect(account.orders).toHaveLength(1);
    expect(account.orders[0].status).toBe('pending');
  });

  it('settles a BUY order and adds shares to the portfolio', () => {
    const placed = placeTradingOrder(
      makeAccount(),
      {
        stockId: 1,
        side: 'buy',
        type: 'market',
        quantity: 2,
      },
      quote,
      100,
      'order-1',
    );

    const result = processTradingOrders(placed, [quote], 101);
    const account = result.account;

    expect(result.fills).toHaveLength(1);
    expect(account.portfolio.holdings['1'].quantity).toBe(2);
    expect(account.wallet.cashBalancePaise).toBe(9_980_000);
    expect(account.wallet.reservedCashPaise).toBe(0);
    expect(account.ledger).toHaveLength(1);
  });

  it('releases unused cash when a BUY limit order fills below its limit', () => {
    const placed = placeTradingOrder(
      makeAccount(),
      {
        stockId: 1,
        side: 'buy',
        type: 'limit',
        quantity: 2,
        limitPricePaise: 12_000,
      },
      quote,
      100,
      'order-2',
    );

    expect(placed.wallet.reservedCashPaise).toBe(24_000);

    const result = processTradingOrders(
      placed,
      [{ stockId: 1, pricePaise: 10_000 }],
      101,
    );

    expect(result.account.wallet.cashBalancePaise).toBe(9_980_000);
    expect(result.account.wallet.reservedCashPaise).toBe(0);
  });

  it('does not execute a BUY limit order above its limit', () => {
    const placed = placeTradingOrder(
      makeAccount(),
      {
        stockId: 1,
        side: 'buy',
        type: 'limit',
        quantity: 1,
        limitPricePaise: 9_000,
      },
      quote,
      100,
      'order-3',
    );

    const result = processTradingOrders(placed, [quote], 101);

    expect(result.fills).toHaveLength(0);
    expect(result.account.orders[0].status).toBe('pending');
    expect(result.account.wallet.reservedCashPaise).toBe(9_000);
  });

  it('rejects a BUY if the execution price exceeds reserved cash', () => {
    const placed = placeTradingOrder(
      makeAccount(),
      {
        stockId: 1,
        side: 'buy',
        type: 'market',
        quantity: 2,
      },
      quote,
      100,
      'order-4',
    );

    const result = processTradingOrders(
      placed,
      [{ stockId: 1, pricePaise: 11_000 }],
      101,
    );

    expect(result.fills).toHaveLength(0);
    expect(result.rejectedOrderIds).toContain('order-4');
    expect(result.account.orders[0].status).toBe('cancelled');
    expect(result.account.wallet.reservedCashPaise).toBe(0);
  });

  it('releases reserved cash when a BUY order is cancelled', () => {
    const placed = placeTradingOrder(
      makeAccount(),
      {
        stockId: 1,
        side: 'buy',
        type: 'limit',
        quantity: 2,
        limitPricePaise: 10_000,
      },
      quote,
      100,
      'order-5',
    );

    const cancelled = cancelTradingOrder(placed, 'order-5');

    expect(cancelled.wallet.reservedCashPaise).toBe(0);
    expect(cancelled.orders[0].status).toBe('cancelled');
  });

  it('prevents selling more shares than the portfolio owns', () => {
    expect(() =>
      placeTradingOrder(
        makeAccount(),
        {
          stockId: 1,
          side: 'sell',
          type: 'market',
          quantity: 1,
        },
        quote,
        100,
        'order-6',
      ),
    ).toThrow('Insufficient available shares');
  });

  it('reserves shares and prevents two pending orders from selling them twice', () => {
    const buyPlaced = placeTradingOrder(
      makeAccount(),
      {
        stockId: 1,
        side: 'buy',
        type: 'market',
        quantity: 2,
      },
      quote,
      100,
      'order-7',
    );

    const bought = processTradingOrders(buyPlaced, [quote], 101).account;

    const sellPlaced = placeTradingOrder(
      bought,
      {
        stockId: 1,
        side: 'sell',
        type: 'market',
        quantity: 2,
      },
      quote,
      102,
      'order-8',
    );

    expect(() =>
      placeTradingOrder(
        sellPlaced,
        {
          stockId: 1,
          side: 'sell',
          type: 'market',
          quantity: 1,
        },
        quote,
        102,
        'order-9',
      ),
    ).toThrow('Insufficient available shares');
  });

  it('settles a SELL order and credits the wallet', () => {
    const buyPlaced = placeTradingOrder(
      makeAccount(),
      {
        stockId: 1,
        side: 'buy',
        type: 'market',
        quantity: 2,
      },
      quote,
      100,
      'order-10',
    );

    const bought = processTradingOrders(buyPlaced, [quote], 101).account;

    const sellPlaced = placeTradingOrder(
      bought,
      {
        stockId: 1,
        side: 'sell',
        type: 'market',
        quantity: 1,
      },
      quote,
      102,
      'order-11',
    );

    const result = processTradingOrders(
      sellPlaced,
      [{ stockId: 1, pricePaise: 12_000 }],
      103,
    );

    expect(result.account.portfolio.holdings['1'].quantity).toBe(1);
    expect(result.account.wallet.cashBalancePaise).toBe(9_992_000);
    expect(result.account.ledger).toHaveLength(2);
  });

  it('does not execute an order before its creation tick', () => {
    const placed = placeTradingOrder(
      makeAccount(),
      {
        stockId: 1,
        side: 'buy',
        type: 'market',
        quantity: 1,
      },
      quote,
      100,
      'order-12',
    );

    const result = processTradingOrders(placed, [quote], 99);

    expect(result.fills).toHaveLength(0);
    expect(result.account.orders[0].status).toBe('pending');
  });

  it('does not fill an order twice', () => {
    const placed = placeTradingOrder(
      makeAccount(),
      {
        stockId: 1,
        side: 'buy',
        type: 'market',
        quantity: 1,
      },
      quote,
      100,
      'order-13',
    );

    const first = processTradingOrders(placed, [quote], 101);
    const second = processTradingOrders(first.account, [quote], 102);

    expect(first.fills).toHaveLength(1);
    expect(second.fills).toHaveLength(0);
    expect(second.account.ledger).toHaveLength(1);
  });
});
