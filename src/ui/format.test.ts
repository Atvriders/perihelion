import { describe, it, expect } from 'vitest'
import { fmtDistance, fmtSpeed, fmtTime, fmtPeriod, NO_VALUE } from './format'

describe('fmtDistance', () => {
  it('prints sub-kilometre values in whole metres', () => {
    expect(fmtDistance(0)).toBe('0 m')
    expect(fmtDistance(5)).toBe('5 m')
    expect(fmtDistance(412.4)).toBe('412 m')
    expect(fmtDistance(999)).toBe('999 m')
  })

  it('switches to kilometres with one decimal from 1 km up to 10 000 km', () => {
    expect(fmtDistance(1000)).toBe('1.0 km')
    expect(fmtDistance(412_800)).toBe('412.8 km')
    expect(fmtDistance(1_737_000)).toBe('1737.0 km')
    expect(fmtDistance(9_999_000)).toBe('9999.0 km')
  })

  it('switches to megametres above 10 000 km', () => {
    expect(fmtDistance(1e7)).toBe('10.00 Mm')
    expect(fmtDistance(3.42e7)).toBe('34.20 Mm')
    expect(fmtDistance(3.84e8)).toBe('384.00 Mm')
  })

  it('climbs to gigametres and terametres for interplanetary distances', () => {
    expect(fmtDistance(1e10)).toBe('10.00 Gm')
    expect(fmtDistance(1.496e11)).toBe('149.60 Gm')
    expect(fmtDistance(4e13)).toBe('40.00 Tm')
  })

  it('keeps the minus sign on a negative altitude', () => {
    expect(fmtDistance(-250)).toBe('-250 m')
    expect(fmtDistance(-412_800)).toBe('-412.8 km')
    expect(fmtDistance(-2e7)).toBe('-20.00 Mm')
  })

  it('renders a placeholder for values that are not real numbers', () => {
    expect(fmtDistance(NaN)).toBe(NO_VALUE)
    expect(fmtDistance(Infinity)).toBe(NO_VALUE)
    expect(fmtDistance(-Infinity)).toBe(NO_VALUE)
  })
})

describe('fmtSpeed', () => {
  it('prints a crawl with one decimal so a soft touchdown is readable', () => {
    expect(fmtSpeed(0)).toBe('0.0 m/s')
    expect(fmtSpeed(2.45)).toBe('2.5 m/s')
    expect(fmtSpeed(9.94)).toBe('9.9 m/s')
  })

  it('prints whole metres per second up to 1 km/s', () => {
    expect(fmtSpeed(10)).toBe('10 m/s')
    expect(fmtSpeed(312.4)).toBe('312 m/s')
    expect(fmtSpeed(999)).toBe('999 m/s')
  })

  it('switches to kilometres per second at 1000 m/s', () => {
    expect(fmtSpeed(1000)).toBe('1.00 km/s')
    expect(fmtSpeed(1940)).toBe('1.94 km/s')
    expect(fmtSpeed(29_780)).toBe('29.78 km/s')
  })

  it('keeps the minus sign on a closing speed', () => {
    expect(fmtSpeed(-312)).toBe('-312 m/s')
    expect(fmtSpeed(-1940)).toBe('-1.94 km/s')
  })

  it('renders a placeholder for values that are not real numbers', () => {
    expect(fmtSpeed(NaN)).toBe(NO_VALUE)
    expect(fmtSpeed(Infinity)).toBe(NO_VALUE)
  })
})

describe('fmtTime', () => {
  it('pads minutes and seconds below an hour', () => {
    expect(fmtTime(0)).toBe('00:00')
    expect(fmtTime(9)).toBe('00:09')
    expect(fmtTime(42)).toBe('00:42')
    expect(fmtTime(605)).toBe('10:05')
    expect(fmtTime(3599)).toBe('59:59')
  })

  it('rolls into hours, leaving the hour field unpadded', () => {
    expect(fmtTime(3600)).toBe('1:00:00')
    expect(fmtTime(3792)).toBe('1:03:12')
    expect(fmtTime(45_296)).toBe('12:34:56')
  })

  it('truncates rather than rounds a partial second', () => {
    expect(fmtTime(41.9)).toBe('00:41')
  })

  it('keeps the minus sign on a countdown', () => {
    expect(fmtTime(-42)).toBe('-00:42')
  })

  it('renders a placeholder for values that are not real numbers', () => {
    expect(fmtTime(NaN)).toBe(NO_VALUE)
    expect(fmtTime(Infinity)).toBe(NO_VALUE)
  })
})

describe('fmtPeriod', () => {
  it('renders a placeholder for an unbound orbit', () => {
    expect(fmtPeriod(null)).toBe(NO_VALUE)
    expect(fmtPeriod(Infinity)).toBe(NO_VALUE)
    expect(fmtPeriod(NaN)).toBe(NO_VALUE)
    expect(fmtPeriod(-10)).toBe(NO_VALUE)
  })

  it('reads a short period as a clock', () => {
    expect(fmtPeriod(42)).toBe('00:42')
    expect(fmtPeriod(7200)).toBe('2:00:00')
  })

  it('switches to days once a clock stops being useful', () => {
    expect(fmtPeriod(360_000)).toBe('4.2 d')
    expect(fmtPeriod(3.1558e7)).toBe('365.3 d')
  })
})
