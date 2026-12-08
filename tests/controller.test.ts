
import { describe, expect, it } from 'vitest'

import { createInitialGameState } from '../src/engine/state'

import {
  advanceControllerByMinutes,
  advanceSimulationFrame,
  createSimulationController,
  pauseSimulation,
  playSimulation,
  setSimulationSpeed,
  skipSimulationMinutes,
} from '../src/engine/controller'

describe('simulation controller', () => {
  it('creates a paused controller at 1x speed', () => {
    const game = createInitialGameState('controller-test')
    const controller = createSimulationController(game)

    expect(controller.game).toEqual(game)
    expect(controller.isPlaying).toBe(false)
    expect(controller.speed).toBe(1)
    expect(controller.history).toEqual({})
  })

  it('starts and pauses the simulation', () => {
    const controller = createSimulationController(
      createInitialGameState('play-pause-test'),
    )

    const playing = playSimulation(controller)

    expect(playing.isPlaying).toBe(true)

    const paused = pauseSimulation(playing)

    expect(paused.isPlaying).toBe(false)
  })

  it('does not create unnecessary state when play or pause is repeated', () => {
    const controller = createSimulationController(
      createInitialGameState('repeat-test'),
    )

    const playing = playSimulation(controller)
    const stillPlaying = playSimulation(playing)

    const paused = pauseSimulation(playing)
    const stillPaused = pauseSimulation(paused)

    expect(stillPlaying).toBe(playing)
    expect(stillPaused).toBe(paused)
  })

  it('supports all configured simulation speeds', () => {
    let controller = createSimulationController(
      createInitialGameState('speed-test'),
    )

    for (const speed of [1, 5, 20, 100] as const) {
      controller = setSimulationSpeed(controller, speed)
      expect(controller.speed).toBe(speed)
    }
  })

  it('rejects an unsupported simulation speed', () => {
    const controller = createSimulationController(
      createInitialGameState('invalid-speed-test'),
    )

    expect(() =>
      setSimulationSpeed(controller, 10 as 1),
    ).toThrow(RangeError)
  })

  it('does not advance while paused', () => {
    const controller = createSimulationController(
      createInitialGameState('paused-frame-test'),
    )

    const next = advanceSimulationFrame(controller)

    expect(next).toBe(controller)
    expect(next.game.tick).toBe(controller.game.tick)
    expect(next.history).toBe(controller.history)
  })

  it('advances by the selected speed while playing', () => {
    let controller = createSimulationController(
      createInitialGameState('frame-speed-test'),
    )

    controller = setSimulationSpeed(controller, 5)
    controller = playSimulation(controller)

    const next = advanceSimulationFrame(controller)

    expect(next.game.tick).toBe(controller.game.tick + 5)
  })

  it('records market history during automatic advancement', () => {
    let controller = createSimulationController(
      createInitialGameState('frame-history-test'),
    )

    controller = playSimulation(controller)
    controller = setSimulationSpeed(controller, 5)

    const next = advanceSimulationFrame(controller)
    const stockId = String(next.game.stocks[0].id)

    expect(next.history[stockId]).toHaveLength(5)
  })

  it('supports manual skip while paused', () => {
    const controller = createSimulationController(
      createInitialGameState('skip-test'),
    )

    const next = skipSimulationMinutes(controller, 10)

    expect(next.game.tick).toBe(controller.game.tick + 10)
    expect(next.isPlaying).toBe(false)
  })

  it('preserves play state during manual skip', () => {
    const controller = playSimulation(
      createSimulationController(
        createInitialGameState('playing-skip-test'),
      ),
    )

    const next = skipSimulationMinutes(controller, 5)

    expect(next.isPlaying).toBe(true)
    expect(next.game.tick).toBe(controller.game.tick + 5)
  })

  it('supports direct advancement by a specified number of minutes', () => {
    const controller = createSimulationController(
      createInitialGameState('direct-advance-test'),
    )

    const next = advanceControllerByMinutes(controller, 20)

    expect(next.game.tick).toBe(controller.game.tick + 20)
  })

  it('rejects invalid advancement amounts', () => {
    const controller = createSimulationController(
      createInitialGameState('invalid-advance-test'),
    )

    expect(() =>
      advanceControllerByMinutes(controller, -1),
    ).toThrow(RangeError)

    expect(() =>
      advanceControllerByMinutes(controller, 1.5),
    ).toThrow(RangeError)
  })

  it('does not change state when advancing zero minutes', () => {
    const controller = createSimulationController(
      createInitialGameState('zero-advance-test'),
    )

    expect(
      advanceControllerByMinutes(controller, 0),
    ).toBe(controller)
  })

  it('produces deterministic results for the same seed and actions', () => {
    const createRun = () => {
      let controller = createSimulationController(
        createInitialGameState('deterministic-controller'),
      )

      controller = playSimulation(controller)
      controller = setSimulationSpeed(controller, 5)
      controller = advanceSimulationFrame(controller)
      controller = advanceSimulationFrame(controller)
      controller = pauseSimulation(controller)

      return controller
    }

    expect(createRun()).toEqual(createRun())
  })

  it('does not mutate the previous controller state', () => {
    const initial = createSimulationController(
      createInitialGameState('immutable-controller-test'),
    )

    const originalTick = initial.game.tick
    const next = advanceControllerByMinutes(initial, 5)

    expect(initial.game.tick).toBe(originalTick)
    expect(initial.history).toEqual({})
    expect(next).not.toBe(initial)
  })
})
