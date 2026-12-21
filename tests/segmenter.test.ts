import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { segmentRequest } from '../src/engine/segmenter.ts'

describe('segmentRequest', () => {
  it('returns one exact segment for a single sentence', () => {
    const request = 'Create a project brief.'

    assert.deepStrictEqual(segmentRequest(request).map((segment) => segment.text), [request])
  })

  it('splits multiple sentences and keeps intervening whitespace', () => {
    const request = 'First sentence.  Second sentence.'

    assert.deepStrictEqual(segmentRequest(request).map((segment) => segment.text), [
      'First sentence.',
      '  Second sentence.',
    ])
  })

  it('splits questions and exclamations', () => {
    const request = 'Can we begin? Yes! Please do.'

    assert.deepStrictEqual(segmentRequest(request).map((segment) => segment.text), [
      'Can we begin?',
      ' Yes!',
      ' Please do.',
    ])
  })

  it('handles multiple paragraphs without dropping blank lines', () => {
    const request = 'First paragraph.\n\nSecond paragraph.\nThird paragraph.'
    const segments = segmentRequest(request)

    assert.equal(segments.length, 3)
    assert.equal(segments[0]?.text, 'First paragraph.')
    assert.equal(segments[1]?.text, '\n\nSecond paragraph.')
    assert.equal(segments[2]?.text, '\nThird paragraph.')
  })

  it('splits newline-separated statements', () => {
    const request = 'First line\nSecond line\nThird line'

    assert.deepStrictEqual(segmentRequest(request).map((segment) => segment.text), [
      'First line\n',
      'Second line\n',
      'Third line',
    ])
  })

  it('keeps bullet markers and splits bullet lines', () => {
    const request = '- First item\n- Second item\n- Third item'

    assert.deepStrictEqual(segmentRequest(request).map((segment) => segment.text), [
      '- First item\n',
      '- Second item\n',
      '- Third item',
    ])
  })

  it('does not split numbered list markers', () => {
    const request = '1. First item\n2. Second item\n3. Third item'

    assert.deepStrictEqual(segmentRequest(request).map((segment) => segment.text), [
      '1. First item\n',
      '2. Second item\n',
      '3. Third item',
    ])
  })

  it('does not split decimal numbers', () => {
    const request = 'Budget is 2.5 hours. Timeline is 3.0 weeks.'

    assert.deepStrictEqual(segmentRequest(request).map((segment) => segment.text), [
      'Budget is 2.5 hours.',
      ' Timeline is 3.0 weeks.',
    ])
  })

  it('avoids splitting common abbreviations', () => {
    const request = 'Dr. Lee is based in the U.S. Next sentence starts here.'

    assert.deepStrictEqual(segmentRequest(request).map((segment) => segment.text), [
      'Dr. Lee is based in the U.S.',
      ' Next sentence starts here.',
    ])
  })

  it('keeps repeated spaces, tabs, and blank lines verbatim', () => {
    const request = 'First   statement.\n\n  Second\tstatement.  '
    const segments = segmentRequest(request)

    assert.equal(segments.map((segment) => segment.text).join(''), request)
    assert.equal(segments[0]?.text, 'First   statement.')
    assert.equal(segments[1]?.text, '\n\n  Second\tstatement.  ')
  })

  it('uses UTF-16 offsets correctly with Unicode and emoji', () => {
    const request = '🚀 Keep the café sign. Then review it.'
    const segments = segmentRequest(request)

    assert.deepStrictEqual(segments.map((segment) => segment.text), [
      '🚀 Keep the café sign.',
      ' Then review it.',
    ])
    for (const segment of segments) {
      assert.equal(request.slice(segment.start, segment.end), segment.text)
    }
  })

  it('returns no segments for empty input', () => {
    assert.deepStrictEqual(segmentRequest(''), [])
  })

  it('returns no segments for whitespace-only input', () => {
    assert.deepStrictEqual(segmentRequest(' \t\r\n  '), [])
  })

  it('sets exact, contiguous offsets and zero-based indices', () => {
    const request = 'Start here.\nThen continue!'
    const segments = segmentRequest(request)

    assert.equal(segments[0]?.start, 0)
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index]
      assert.ok(segment)
      assert.equal(segment.index, index)
      assert.equal(segment.start, index === 0 ? 0 : segments[index - 1]?.end)
      assert.equal(request.slice(segment.start, segment.end), segment.text)
    }
    assert.equal(segments.at(-1)?.end, request.length)
  })

  it('reconstructs the original text in source order', () => {
    const request = '  Scope?\n\n- First item!\nBudget: 2.5 days.  '
    const segments = segmentRequest(request)

    assert.equal(segments.map((segment) => segment.text).join(''), request)
    assert.deepStrictEqual(
      [...segments].sort((left, right) => left.start - right.start),
      segments,
    )
  })

  it('generates unique stable IDs and indices within an analysis', () => {
    const request = 'First. Second. Third.'
    const firstRun = segmentRequest(request)
    const secondRun = segmentRequest(request)

    assert.deepStrictEqual(firstRun, secondRun)
    assert.equal(new Set(firstRun.map((segment) => segment.id)).size, firstRun.length)
    assert.deepStrictEqual(firstRun.map((segment) => segment.index), [0, 1, 2])
  })
})
