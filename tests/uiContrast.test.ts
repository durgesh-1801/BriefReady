import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, it } from 'node:test'

function readThemeColor(css: string, name: string): string {
  const value = css.match(new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`, 'iu'))?.[1]
  assert.ok(value, `Expected --color-${name} in the stylesheet`)
  return value
}

function relativeLuminance(hex: string): number {
  const channels = hex.slice(1).match(/../gu)?.map((channel) => Number.parseInt(channel, 16) / 255)
  assert.ok(channels && channels.length === 3)
  const linear = channels.map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!
}

function contrastRatio(first: string, second: string): number {
  const firstLuminance = relativeLuminance(first)
  const secondLuminance = relativeLuminance(second)
  return (Math.max(firstLuminance, secondLuminance) + 0.05) / (Math.min(firstLuminance, secondLuminance) + 0.05)
}

describe('UI semantic text contrast', () => {
  it('keeps muted normal text above WCAG AA on its workspace surfaces', async () => {
    const css = await readFile(new URL('../src/styles/index.css', import.meta.url), 'utf8')
    const mutedText = readThemeColor(css, 'ink-muted')
    const backgrounds = ['canvas', 'sidebar', 'paper', 'paper-muted']

    for (const backgroundName of backgrounds) {
      const background = readThemeColor(css, backgroundName)
      assert.ok(
        contrastRatio(mutedText, background) >= 4.5,
        `Expected muted text ${mutedText} on ${backgroundName} ${background} to meet 4.5:1`,
      )
    }
  })

  it('keeps each semantic status color readable on its status wash', async () => {
    const css = await readFile(new URL('../src/styles/index.css', import.meta.url), 'utf8')
    const statuses = ['confirmed', 'unclear', 'missing'] as const

    for (const status of statuses) {
      const foreground = readThemeColor(css, status)
      const background = readThemeColor(css, `${status}-wash`)
      assert.ok(
        contrastRatio(foreground, background) >= 4.5,
        `Expected ${status} text ${foreground} on ${background} to meet 4.5:1`,
      )
    }
  })
})
