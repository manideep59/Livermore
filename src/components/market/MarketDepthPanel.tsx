import type { MarketDepthSnapshot, MarketDepthLevel } from '../../engine/market/depth'

function money(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function DepthSide({ levels, side, maxQuantity }: { levels: MarketDepthLevel[]; side: 'bid' | 'ask'; maxQuantity: number }) {
  return <div className={`depth-side depth-${side}`}>
    <div className="depth-side-heading"><b>{side === 'bid' ? 'Bids' : 'Asks'}</b><span>Price · Qty · Orders</span></div>
    {levels.map((level, index) => <div className="depth-level" key={`${side}-${level.pricePaise}-${index}`}>
      <span className="depth-bar-track"><i style={{ width: `${Math.max(3, level.quantity / Math.max(1, maxQuantity) * 100)}%` }}/></span>
      <b>{money(level.pricePaise)}</b><span>{level.quantity.toLocaleString('en-IN')}</span><small>{level.orderCount}</small>
    </div>)}
  </div>
}

export function MarketDepthPanel({ depth, title = 'Market depth', subtitle = 'Synthetic Level-2 liquidity model' }: { depth: MarketDepthSnapshot; title?: string; subtitle?: string }) {
  const maxQuantity = Math.max(...depth.bids.map((level) => level.quantity), ...depth.asks.map((level) => level.quantity), 1)
  const imbalanceLabel = depth.imbalance > 0.08 ? 'Bid-heavy' : depth.imbalance < -0.08 ? 'Ask-heavy' : 'Balanced'
  return <section className="panel market-depth-panel">
    <div className="panel-heading"><div><h2>{title}</h2><p>{subtitle}</p></div><span className="neutral-pill">5 price levels</span></div>
    <div className="depth-summary">
      <span><small>Mid</small><b>{money(depth.midPricePaise)}</b></span>
      <span><small>Spread</small><b>{money(depth.spreadPaise)}</b></span>
      <span><small>Bid / ask imbalance</small><b>{imbalanceLabel} · {(depth.imbalance * 100).toFixed(1)}%</b></span>
    </div>
    <div className="depth-book-grid">
      <DepthSide levels={depth.bids} side="bid" maxQuantity={maxQuantity}/>
      <DepthSide levels={depth.asks} side="ask" maxQuantity={maxQuantity}/>
    </div>
    <div className="depth-footer"><span>Bid quantity {depth.bidQuantity.toLocaleString('en-IN')}</span><span>Ask quantity {depth.askQuantity.toLocaleString('en-IN')}</span></div>
    <p className="muted tiny depth-disclaimer">Simulated liquidity generated deterministically from the game seed, instrument characteristics and market tick. Not live exchange order-book data.</p>
  </section>
}
