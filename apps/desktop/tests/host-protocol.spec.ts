import { describe, expect, it } from 'vitest'
import {
  desktopLoopbackUrl,
  isSameOriginNavigation,
  parseDesktopHostMessage,
} from '../src/host-protocol.ts'

describe('desktop host protocol', () => {
  it('accepts a ready message only for a valid loopback origin', () => {
    expect(parseDesktopHostMessage({
      type: 'ready',
      url: 'http://127.0.0.1:43210/',
      cwd: 'C:/Projects/demo',
      nodeVersion: '24.23.0',
    })).toEqual({
      type: 'ready',
      url: 'http://127.0.0.1:43210/',
      cwd: 'C:/Projects/demo',
      nodeVersion: '24.23.0',
    })
  })

  it.each([
    'http://localhost:43210/',
    'http://127.0.0.1/',
    'https://127.0.0.1:43210/',
    'http://127.0.0.1:43210/private',
    'http://127.0.0.1:43210/?redirect=https://evil.example',
    'http://user@127.0.0.1:43210/',
    'http://127.0.0.1:65536/',
    'file:///C:/project/index.html',
    'https://evil.example/',
  ])('rejects unsafe host address %s', url => {
    expect(parseDesktopHostMessage({ type: 'ready', url })).toBeUndefined()
  })

  it('rejects malformed or unknown messages and bounds diagnostics', () => {
    expect(parseDesktopHostMessage(null)).toBeUndefined()
    expect(parseDesktopHostMessage({ type: 'ready', url: 7, nodeVersion: '24.23.0' })).toBeUndefined()
    expect(parseDesktopHostMessage({ type: 'ready', url: 'http://127.0.0.1:43210/' })).toBeUndefined()
    expect(parseDesktopHostMessage({ type: 'ready', url: 'http://127.0.0.1:43210/', nodeVersion: '22.19.0' })).toBeUndefined()
    expect(parseDesktopHostMessage({ type: 'other' })).toBeUndefined()
    expect(parseDesktopHostMessage({ type: 'startup-error', message: 'x'.repeat(9000) }))
      .toMatchObject({ type: 'startup-error', message: 'x'.repeat(8000) })
  })

  it('permits navigation only inside the exact local app origin', () => {
    const origin = 'http://127.0.0.1:43210'
    expect(isSameOriginNavigation(origin + '/settings', origin)).toBe(true)
    expect(isSameOriginNavigation('http://127.0.0.1:43211/', origin)).toBe(false)
    expect(isSameOriginNavigation('http://localhost:43210/', origin)).toBe(false)
    expect(isSameOriginNavigation('https://example.com/', origin)).toBe(false)
    expect(isSameOriginNavigation('not a url', origin)).toBe(false)
  })

  it('validates ports before producing the loopback URL', () => {
    expect(desktopLoopbackUrl(43210)).toBe('http://127.0.0.1:43210/')
    expect(() => desktopLoopbackUrl(0)).toThrow(RangeError)
    expect(() => desktopLoopbackUrl(65536)).toThrow(RangeError)
  })
})
