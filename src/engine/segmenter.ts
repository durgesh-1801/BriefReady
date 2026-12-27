export interface RequestSegment {
  id: string
  text: string
  start: number
  end: number
  index: number
}

const SINGLE_WORD_ABBREVIATIONS = new Set([
  'mr',
  'mrs',
  'ms',
  'dr',
  'prof',
  'sr',
  'jr',
  'st',
  'vs',
  'etc',
  'inc',
  'ltd',
  'no',
  'dept',
  'approx',
  'fig',
  'vol',
  'rev',
  'gen',
  'sen',
  'rep',
  'gov',
  'pres',
  'capt',
  'lt',
  'col',
  'rs',
])

/**
 * Splits a request at clear sentence and line boundaries while retaining the
 * source text verbatim. Offsets are UTF-16 indices; end is exclusive.
 */
export function segmentRequest(originalRequest: string): RequestSegment[] {
  if (originalRequest.trim().length === 0) return []

  const segments: RequestSegment[] = []
  const abbreviationPeriods = findDottedAbbreviationPeriods(originalRequest)
  let segmentStart = 0

  const appendSegment = (end: number): void => {
    if (end <= segmentStart) return
    const text = originalRequest.slice(segmentStart, end)
    if (text.trim().length === 0) return

    const index = segments.length
    segments.push({
      id: `segment-${index + 1}`,
      text,
      start: segmentStart,
      end,
      index,
    })
    segmentStart = end
  }

  for (let index = 0; index < originalRequest.length; index += 1) {
    const character = originalRequest[index]

    if (character === '\r' || character === '\n') {
      const end = character === '\r' && originalRequest[index + 1] === '\n'
        ? index + 2
        : index + 1
      appendSegment(end)
      if (end === index + 2) index += 1
      continue
    }

    if (isSentenceEnding(originalRequest, index, abbreviationPeriods)) {
      const end = sentenceEnd(originalRequest, index)
      appendSegment(end)
      index = end - 1
    }
  }

  if (segmentStart < originalRequest.length) {
    const remainingText = originalRequest.slice(segmentStart)
    if (remainingText.trim().length > 0) {
      appendSegment(originalRequest.length)
    } else if (segments.length > 0) {
      const lastSegment = segments[segments.length - 1]
      if (lastSegment) {
        lastSegment.text = originalRequest.slice(lastSegment.start)
        lastSegment.end = originalRequest.length
      }
    }
  }

  return segments
}

function isSentenceEnding(
  text: string,
  index: number,
  abbreviationPeriods: ReadonlySet<number>,
): boolean {
  const character = text[index]
  if (character !== '.' && character !== '?' && character !== '!') return false
  if (
    character === '.' &&
    abbreviationPeriods.has(index) &&
    !isUppercaseDottedAbbreviationSentenceEnd(text, index)
  ) return false

  if (character === '.' && isDecimalPoint(text, index)) return false
  if (character === '.' && isNumberedListMarker(text, index)) return false
  if (character === '.' && isSingleWordAbbreviation(text, index)) return false
  if (character === '.' && isLikelyInitial(text, index)) return false

  const end = sentenceEnd(text, index)
  const nextCharacter = text[end]
  return nextCharacter === undefined || /\s/u.test(nextCharacter)
}

function sentenceEnd(text: string, punctuationIndex: number): number {
  let end = punctuationIndex + 1
  while (end < text.length && '"\'”’)]}'.includes(text[end] ?? '')) {
    end += 1
  }
  return end
}

function isDecimalPoint(text: string, index: number): boolean {
  const previous = text[index - 1]
  const next = text[index + 1]
  return previous !== undefined && next !== undefined && /\d/u.test(previous) && /\d/u.test(next)
}

function isNumberedListMarker(text: string, index: number): boolean {
  const lineStart = Math.max(text.lastIndexOf('\n', index - 1), text.lastIndexOf('\r', index - 1)) + 1
  const linePrefix = text.slice(lineStart, index)
  return /^\s*\d+$/u.test(linePrefix) && /\s/u.test(text[index + 1] ?? '')
}

function isSingleWordAbbreviation(text: string, index: number): boolean {
  const prefix = text.slice(0, index)
  const match = prefix.match(/(?:^|[\s([{"'“])([A-Za-z]+)$/u)
  return match?.[1] !== undefined && SINGLE_WORD_ABBREVIATIONS.has(match[1].toLowerCase())
}

function isLikelyInitial(text: string, index: number): boolean {
  const prefix = text.slice(0, index)
  const initial = prefix.match(/(?:^|[\s([{"'“])([A-Z])$/u)
  if (!initial) return false

  const followingWord = text.slice(index + 1).match(/^\s+([A-Z])/u)
  return followingWord !== null
}

function isUppercaseDottedAbbreviationSentenceEnd(text: string, index: number): boolean {
  const prefix = text.slice(0, index + 1)
  if (!/\b(?:U\.S\.|U\.K\.)$/iu.test(prefix)) return false
  return /^\s+[A-Z]/u.test(text.slice(index + 1))
}

function findDottedAbbreviationPeriods(text: string): Set<number> {
  const periods = new Set<number>()
  const abbreviations = /\b(?:e\.g\.|i\.e\.|u\.s\.|u\.k\.)/giu

  for (const match of text.matchAll(abbreviations)) {
    const start = match.index
    const abbreviation = match[0]
    for (let offset = 0; offset < abbreviation.length; offset += 1) {
      if (abbreviation[offset] === '.') periods.add(start + offset)
    }
  }

  return periods
}
