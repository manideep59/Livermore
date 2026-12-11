import { useEffect, useMemo, useRef } from 'react'
import {
  CandlestickSeries,
  createChart,
  createSeriesMarkers,
  HistogramSeries,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  type SeriesType,
  type SeriesMarker,
  type UTCTimestamp,
} from 'lightweight-charts'
import { getChartCandles } from '../../engine/market/history'
import type { CandleInterval } from '../../engine/market/candles'
import { tickToParts } from '../../engine/clock'
import type { SimulationControllerState } from '../../engine/controller'
import type { ChartIndicator } from '../../features/dashboard/chartAnalytics'
import { calculateChartIndicators, calculateMacd } from '../../features/dashboard/chartAnalytics'
import type { ChartPanelConfig } from '../../features/dashboard/dashboardStore'

const timeframes: CandleInterval[] = ['1m', '5m', '15m', '1h', '1d']
const indicators: { id: ChartIndicator; label: string }[] = [
  { id: 'sma', label: 'SMA 20' }, { id: 'ema', label: 'EMA 20' },
  { id: 'vwap', label: 'VWAP' }, { id: 'bollinger', label: 'Bollinger' },
  { id: 'rsi', label: 'RSI 14' }, { id: 'macd', label: 'MACD' },
]

function chartTime(tick: number): UTCTimestamp {
  const parts = tickToParts(tick)
  return (Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) / 1000) as UTCTimestamp
}

function formatPrice(value: number): string {
  return `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function InteractiveCandlestickChart({ panel, state, onConfigChange }: {
  panel: ChartPanelConfig
  state: SimulationControllerState
  onConfigChange: (patch: Partial<Pick<ChartPanelConfig, 'stockId' | 'timeframe' | 'indicators'>>) => void
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const seriesRef = useRef<ISeriesApi<SeriesType>[]>([])
  const stocks = state.game.stocks
  const selectedStock = stocks.find((stock) => stock.id === panel.stockId) ?? stocks[0]
  const timeframe = panel.timeframe ?? '1m'
  const enabled = useMemo(() => panel.indicators ?? [], [panel.indicators])
  const candles = useMemo(
    () => selectedStock ? getChartCandles(state.history, selectedStock.id, timeframe) : [],
    [state.history, selectedStock, timeframe],
  )
  const analytics = useMemo(() => calculateChartIndicators(candles), [candles])
  const macd = useMemo(() => calculateMacd(candles), [candles])
  const latest = candles[candles.length - 1]
  const change = latest && candles.length > 1
    ? (latest.close / candles[0].open - 1) * 100
    : 0

  useEffect(() => {
    const element = containerRef.current
    if (!element) return
    const chart = createChart(element, {
      width: element.clientWidth,
      height: 300,
      layout: { background: { color: '#17223C' }, textColor: '#A8B3C7', fontFamily: 'Inter, sans-serif' },
      grid: { vertLines: { color: 'rgba(150,170,195,.08)' }, horzLines: { color: 'rgba(150,170,195,.12)' } },
      rightPriceScale: { borderColor: 'rgba(150,170,195,.18)' },
      timeScale: { borderColor: 'rgba(150,170,195,.18)', timeVisible: true, secondsVisible: false },
      crosshair: { vertLine: { color: '#5BC0BE', labelBackgroundColor: '#3A506B' }, horzLine: { color: '#5BC0BE', labelBackgroundColor: '#3A506B' } },
      handleScroll: { mouseWheel: true, pressedMouseMove: true },
      handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: true },
    })
    chartRef.current = chart
    const resize = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width
      if (width) chart.applyOptions({ width })
    })
    resize.observe(element)
    return () => {
      resize.disconnect()
      // The chart owns all series. Clear their references before removing the
      // chart so a Strict Mode teardown/remount cannot remove stale series
      // from the newly created chart instance.
      if (chartRef.current === chart) {
        seriesRef.current = []
        chartRef.current = null
      }
      chart.remove()
    }
  }, [])

  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    chart.priceScale('right').applyOptions({ autoScale: true })
    // Preserve the user's zoom/pan range while refreshing simulated candles.
    const visibleRange = chart.timeScale().getVisibleLogicalRange()
    // Remove the previous data/config series before drawing the updated view.
    seriesRef.current.forEach((series) => chart.removeSeries(series))
    seriesRef.current = []
    while (chart.panes().length > 1) chart.removePane(chart.panes().length - 1)
    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#35D07F', downColor: '#FF647C', borderUpColor: '#35D07F',
      borderDownColor: '#FF647C', wickUpColor: '#35D07F', wickDownColor: '#FF647C',
    })
    seriesRef.current.push(candleSeries as ISeriesApi<SeriesType>)
    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' }, priceScaleId: 'volume',
    })
    seriesRef.current.push(volumeSeries as ISeriesApi<SeriesType>)
    chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } })
    candleSeries.setData(candles.map((candle) => ({
      time: chartTime(candle.startTick), open: candle.open, high: candle.high,
      low: candle.low, close: candle.close,
    })))
    const markerForTrade = (tick: number, side: 'buy' | 'sell', label: string): SeriesMarker<UTCTimestamp> | null => {
      let matchedTick: number | undefined
      for (const candle of candles) {
        if (candle.startTick <= tick) matchedTick = candle.startTick
        else break
      }
      if (matchedTick === undefined) return null
      return {
        time: chartTime(matchedTick),
        position: side === 'buy' ? 'belowBar' : 'aboveBar',
        color: side === 'buy' ? '#35D07F' : '#FF647C',
        shape: side === 'buy' ? 'arrowUp' : 'arrowDown',
        text: label,
      }
    }
    const stockMarkers = state.tradingAccount.ledger
      .filter((trade) => String(trade.stockId) === String(selectedStock?.id))
      .map((trade) => markerForTrade(trade.executedAt, trade.side, `${trade.side.toUpperCase()} ${trade.quantity}`))
    const optionMarkers = (state.optionsAccount?.optionTradeLedger ?? []).flatMap((trade) => {
      const position = state.optionsAccount?.optionPositions.find((item) => item.contract.id === trade.contractId)
      if (!position || String(position.contract.underlyingStockId) !== String(selectedStock?.id)) return []
      const side = trade.action === 'open-long' || trade.action === 'close-short' ? 'buy' : 'sell'
      const marker = markerForTrade(trade.executedAtTick, side, `OPT ${side.toUpperCase()} ${trade.lots}L`)
      return marker ? [marker] : []
    })
    const tradeMarkers = [...stockMarkers, ...optionMarkers].filter((marker): marker is SeriesMarker<UTCTimestamp> => marker !== null)
    createSeriesMarkers(candleSeries, tradeMarkers)
    volumeSeries.setData(candles.map((candle) => ({
      time: chartTime(candle.startTick), value: candle.volume,
      color: candle.close >= candle.open ? 'rgba(53,208,127,.35)' : 'rgba(255,100,124,.35)',
    })))
    const addLine = (data: { time: number; value: number }[], color: string, title: string) => {
      const series = chart.addSeries(LineSeries, {
        color, lineWidth: 2, title, priceLineVisible: false, lastValueVisible: true,
        crosshairMarkerVisible: false,
      })
      series.setData(data.map((item) => ({ time: chartTime(item.time), value: item.value })))
      seriesRef.current.push(series as ISeriesApi<SeriesType>)
    }
    if (enabled.includes('sma')) addLine(analytics.sma, '#F6BD60', 'SMA 20')
    if (enabled.includes('ema')) addLine(analytics.ema, '#5BC0BE', 'EMA 20')
    if (enabled.includes('vwap')) addLine(analytics.vwap, '#B69CFF', 'VWAP')
    if (enabled.includes('bollinger')) {
      const upper = analytics.bollinger.map((item) => ({ time: item.time, value: item.upper }))
      const lower = analytics.bollinger.map((item) => ({ time: item.time, value: item.lower }))
      addLine(upper, 'rgba(168,179,199,.8)', 'BB Upper')
      addLine(lower, 'rgba(168,179,199,.8)', 'BB Lower')
    }
    if (enabled.includes('rsi') && analytics.rsi.length) {
      chart.addPane()
      const rsiSeries = chart.addSeries(LineSeries, {
        color: '#F6BD60', lineWidth: 2, title: 'RSI 14',
        priceLineVisible: false, lastValueVisible: true,
      }, 1)
      rsiSeries.setData(analytics.rsi.map((item) => ({ time: chartTime(item.time), value: item.value })))
      seriesRef.current.push(rsiSeries as ISeriesApi<SeriesType>)
    }
    if (enabled.includes('macd') && macd.length) {
      const paneIndex = chart.panes().length
      chart.addPane()
      const macdLine = chart.addSeries(LineSeries, {
        color: '#5BC0BE', lineWidth: 2, title: 'MACD', priceLineVisible: false,
      }, paneIndex)
      const signalLine = chart.addSeries(LineSeries, {
        color: '#F6BD60', lineWidth: 1, title: 'Signal', priceLineVisible: false,
      }, paneIndex)
      const histogram = chart.addSeries(HistogramSeries, {
        priceLineVisible: false, lastValueVisible: false,
      }, paneIndex)
      macdLine.setData(macd.map((item) => ({ time: chartTime(item.time), value: item.macd })))
      signalLine.setData(macd.map((item) => ({ time: chartTime(item.time), value: item.signal })))
      histogram.setData(macd.map((item) => ({ time: chartTime(item.time), value: item.histogram, color: item.histogram >= 0 ? 'rgba(53,208,127,.5)' : 'rgba(255,100,124,.5)' })))
      seriesRef.current.push(macdLine as ISeriesApi<SeriesType>, signalLine as ISeriesApi<SeriesType>, histogram as ISeriesApi<SeriesType>)
    }
    if (visibleRange) chart.timeScale().setVisibleLogicalRange(visibleRange)
    else chart.timeScale().fitContent()
  }, [candles, analytics, macd, enabled, state.tradingAccount.ledger, state.optionsAccount, selectedStock?.id])

  const toggleIndicator = (indicator: ChartIndicator) => {
    onConfigChange({ indicators: enabled.includes(indicator)
      ? enabled.filter((item) => item !== indicator)
      : [...enabled, indicator] })
  }

  return <div className="interactive-chart">
    <div className="chart-controls">
      <label>Instrument<select aria-label="Chart instrument" value={selectedStock?.id ?? ''} onChange={(event) => onConfigChange({ stockId: Number(event.target.value) })}>
        {stocks.map((stock) => <option key={stock.id} value={stock.id}>{stock.symbol} · {stock.name}</option>)}
      </select></label>
      <label>Timeframe<select aria-label="Chart timeframe" value={timeframe} onChange={(event) => onConfigChange({ timeframe: event.target.value as CandleInterval })}>
        {timeframes.map((item) => <option key={item} value={item}>{item}</option>)}
      </select></label>
      <span className="chart-data-count">{candles.length} candles</span>
    </div>
    <div className="indicator-toolbar" aria-label="Technical indicators">
      {indicators.map((item) => <button key={item.id} className={enabled.includes(item.id) ? 'active' : ''} aria-pressed={enabled.includes(item.id)} onClick={() => toggleIndicator(item.id)}>{item.label}</button>)}
    </div>
    <div className="chart-live-summary">
      <strong>{latest ? formatPrice(latest.close) : '—'}</strong>
      <span className={change >= 0 ? 'positive-pill' : 'negative-pill'}>{change >= 0 ? '+' : ''}{change.toFixed(2)}%</span>
      {enabled.includes('rsi') && <span>RSI 14: {analytics.rsi.at(-1)?.value.toFixed(1) ?? '—'}</span>}
      {enabled.includes('macd') && <span>MACD: {macd.at(-1)?.macd.toFixed(3) ?? '—'} · Signal {macd.at(-1)?.signal.toFixed(3) ?? '—'}</span>}
    </div>
    <div className="chart-canvas-wrap"><div ref={containerRef} className="chart-canvas" />{!candles.length && <div className="chart-empty-overlay"><strong>No candle history yet</strong><span>Advance the simulation during market hours to build this instrument's chart.</span></div>}</div>
  </div>
}
