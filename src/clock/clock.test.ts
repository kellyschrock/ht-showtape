import { describe, expect, it } from 'vitest'
import { InternalClock } from './clock'

describe('InternalClock', () => {
  it('runs from where it was paused and seeks while running or held', () => {
    let wall = 1000
    const clock = new InternalClock(() => wall)
    expect(clock.now()).toBe(0)
    clock.play()
    wall += 500
    expect(clock.now()).toBe(500)
    clock.pause()
    wall += 10_000
    expect(clock.now()).toBe(500)
    clock.seek(2000)
    clock.play()
    wall += 250
    expect(clock.now()).toBe(2250)
    clock.seek(100)
    expect(clock.now()).toBe(100)
  })

  it('runs at its rate, changing speed without a jump', () => {
    let wall = 0
    const clock = new InternalClock(() => wall)
    clock.setRate(0.5)
    clock.play()
    wall += 1000
    expect(clock.now()).toBe(500)
    clock.setRate(0.25)
    expect(clock.now()).toBe(500)
    wall += 1000
    expect(clock.now()).toBe(750)
    clock.pause()
    clock.setRate(1)
    wall += 1000
    expect(clock.now()).toBe(750)
    clock.play()
    wall += 100
    expect(clock.now()).toBe(850)
    clock.seek(0)
    clock.setRate(0)
    expect(clock.rate).toBe(1)
  })
})
