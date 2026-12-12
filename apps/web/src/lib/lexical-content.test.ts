import { QuoteNode } from '@lexical/rich-text'
import type { SerializedEditorState } from 'lexical'
import { $getRoot, createEditor } from 'lexical'
import { describe, expect, it } from 'vitest'

import {
  canRenderLexicalContent,
  normalizeLexicalContent,
} from './lexical-content'

const state = (children: Record<string, unknown>[]) =>
  ({ root: { children, type: 'root', version: 1 } }) as SerializedEditorState

describe('Core Lexical content normalization', () => {
  it('falls back before SSR for unsupported nodes and malformed JSON', () => {
    const supported = new Set(['root', 'paragraph', 'text', 'quote'])
    expect(
      canRenderLexicalContent(
        JSON.stringify(
          state([{ type: 'paragraph', version: 1, children: [] }]),
        ),
        supported,
      ),
    ).toBe(true)
    expect(
      canRenderLexicalContent(
        JSON.stringify(state([{ type: 'future-core-node', version: 1 }])),
        supported,
      ),
    ).toBe(false)
    expect(canRenderLexicalContent('{', supported)).toBe(false)
    expect(canRenderLexicalContent('null', supported)).toBe(false)
    expect(canRenderLexicalContent('{}', supported)).toBe(false)
  })
  it('preserves prose and chart data from a Core 18.2.5 document', () => {
    const paragraph = (text: string) => ({
      children: [{ text, type: 'text', version: 1 }],
      type: 'paragraph',
      version: 1,
    })
    const spec = {
      data: [{ after: 0, before: 36, component: 'Toolbar' }],
      series: [{ key: 'before' }, { key: 'after' }],
      type: 'bar',
      version: 1,
      x: 'component',
    }
    const original = state([
      paragraph('Before the chart'),
      { spec: JSON.stringify(spec), type: 'chart', version: 1 },
      paragraph('After the chart'),
    ])
    const supported = new Set(['root', 'paragraph', 'text', 'quote'])

    expect(canRenderLexicalContent(JSON.stringify(original), supported)).toBe(
      true,
    )
    const editor = createEditor({ nodes: [QuoteNode] })
    const rendered = editor.parseEditorState(normalizeLexicalContent(original))
    expect(rendered.read(() => $getRoot().getTextContent())).toMatch(
      /Before the chart[\s\S]*Toolbar: before: 36, after: 0[\s\S]*After the chart/,
    )
    expect(original.root.children[1]).toMatchObject({ type: 'chart' })
  })

  it.each([
    ['slope', {}, 'fix: before: 111, after: 281'],
    ['treemap', { group: 'area' }, 'fix [runtime]: before: 111'],
    ['sunburst', { group: 'area' }, 'fix [runtime]: before: 111'],
    ['waffle', {}, 'fix: before: 111'],
    ['split', {}, 'fix: before: 111'],
    ['radar', { normalize: true }, 'fix: before: 111, after: 281'],
    [
      'beeswarm',
      { group: 'area', refs: [{ label: 'Target', y: 100 }] },
      'fix [runtime]: before: 111',
    ],
  ])(
    'preserves the surrounding prose for a Core 18.3.0 %s chart',
    (type, options, row) => {
      const paragraph = (text: string) => ({
        children: [{ text, type: 'text', version: 1 }],
        type: 'paragraph',
        version: 1,
      })
      const spec = {
        version: 1,
        type,
        x: 'category',
        series: ['slope', 'radar'].includes(type)
          ? [{ key: 'before' }, { key: 'after' }]
          : [{ key: 'before' }],
        data: [
          { category: 'feat', area: 'editor', before: 217, after: 389 },
          { category: 'fix', area: 'runtime', before: 111, after: 281 },
          { category: 'docs', before: 0, after: 8 },
        ],
        ...options,
      }
      const source = state([
        paragraph('Before the chart'),
        { type: 'chart', version: 1, spec: JSON.stringify(spec) },
        paragraph('After the chart'),
      ])
      const editor = createEditor({ nodes: [QuoteNode] })
      const rendered = editor.parseEditorState(normalizeLexicalContent(source))
      const text = rendered.read(() => $getRoot().getTextContent())
      expect(text).not.toContain('Chart data unavailable')
      expect(text.indexOf(row)).toBeGreaterThan(
        text.indexOf('Before the chart'),
      )
      expect(text.indexOf('After the chart')).toBeGreaterThan(text.indexOf(row))
      expect(text).toContain('docs: before: 0')
      if (type === 'beeswarm') expect(text).toContain('Reference: Target: 100')
    },
  )

  it.each(['{', 'null', '{"version":2}', ' '.repeat(256_001)])(
    'keeps malformed or unsupported chart blocks local (%#)',
    (spec) => {
      const original = state([{ spec, type: 'chart', version: 1 }])
      expect(
        canRenderLexicalContent(
          JSON.stringify(original),
          new Set(['root', 'paragraph', 'text']),
        ),
      ).toBe(true)
      expect(normalizeLexicalContent(original).root.children[0]).toMatchObject({
        children: [{ text: 'Chart data unavailable' }],
        type: 'paragraph',
      })
    },
  )

  it('bounds chart data and preserves zero and missing values', () => {
    const original = state([
      {
        spec: JSON.stringify({
          data: Array.from({ length: 60 }, (_, i) => ({
            label: `row ${i}`,
            value: i === 0 ? 0 : null,
          })),
          series: [{ key: 'value', label: 'Count' }, { key: 'constructor' }],
          title: 'Results',
          type: 'line',
          version: 1,
          x: 'label',
        }),
        type: 'chart',
        version: 1,
      },
    ])
    const editor = createEditor({ nodes: [QuoteNode] })
    const rendered = editor.parseEditorState(normalizeLexicalContent(original))
    const text = rendered.read(() => $getRoot().getTextContent())
    expect(text).toContain('Results (chart data)')
    expect(text).toContain('row 0: Count: 0, constructor: —')
    expect(text).toContain('row 49: Count: —, constructor: —')
    expect(text).not.toContain('row 50')
    expect(text).toContain('Chart data truncated')
  })

  it('preserves bounded captions and distinguishes valid empty chart data', () => {
    const original = state([
      {
        spec: JSON.stringify({
          data: [],
          note: 'Draft numbers',
          series: [{ key: 'value' }],
          source: 'Local sample',
          subtitle: 's'.repeat(140),
          title: 'Benchmarks',
          type: 'bar',
          version: 1,
          x: 'category',
        }),
        type: 'chart',
        version: 1,
      },
    ])
    const normalized = normalizeLexicalContent(original)
    expect(normalized.root.children[0]).toMatchObject({
      children: [
        { children: [{ text: 'Benchmarks (chart data)' }] },
        { children: [{ text: 's'.repeat(120) }] },
        { children: [{ text: 'No data yet' }] },
        { children: [{ text: 'Draft numbers' }] },
        { children: [{ text: 'Source: Local sample' }] },
      ],
      type: 'quote',
    })
  })

  it.each([
    ['ms', '0 ms', '22 ms', '−2 ms'],
    ['%', '0%', '22%', '−2%'],
    ['$', '$0', '$22', '−$2'],
  ])(
    'uses %s only for finite numeric series values',
    (unit, zero, value, negative) => {
      const original = state([
        {
          spec: JSON.stringify({
            data: [
              { category: 123, zero: 0, value: 22, negative: -2, text: 'raw' },
            ],
            format: { unit },
            series: ['zero', 'value', 'negative', 'missing', 'text'].map(
              (key) => ({ key }),
            ),
            type: 'line',
            version: 1,
            x: 'category',
          }),
          type: 'chart',
          version: 1,
        },
      ])
      const editor = createEditor({ nodes: [QuoteNode] })
      const normalized = editor.parseEditorState(
        normalizeLexicalContent(original),
      )
      expect(normalized.read(() => $getRoot().getTextContent())).toContain(
        `123: zero: ${zero}, value: ${value}, negative: ${negative}, missing: —, text: raw`,
      )
    },
  )

  it('keeps waterfall intervals, lanes and repeated titles in data order', () => {
    const spec = {
      data: [
        { name: 'Build', id: 'a', worker: 0, start: 0, end: 15 },
        { name: 'Build', id: 'b', worker: 'B', start: 20, end: null },
        { name: 'Observe', id: 'c', worker: 'B', start: 21 },
      ],
      format: { unit: 'ms' },
      lane: 'worker',
      rowKey: 'id',
      series: [
        { key: 'start', label: 'From' },
        { key: 'end', label: 'To' },
      ],
      type: 'waterfall',
      version: 1,
      x: 'name',
    }
    const editor = createEditor({ nodes: [QuoteNode] })
    const normalized = editor.parseEditorState(
      normalizeLexicalContent(
        state([{ spec: JSON.stringify(spec), type: 'chart', version: 1 }]),
      ),
    )
    const text = normalized.read(() => $getRoot().getTextContent())
    const completed = 'Build [0]: From: 0 ms, To: 15 ms'
    const unfinished = 'Build [B]: From: 20 ms, To: unfinished'
    expect(text).toContain(completed)
    expect(text.indexOf(unfinished)).toBeGreaterThan(text.indexOf(completed))
    expect(text).toContain('Observe [B]: From: 21 ms, To: —')
  })

  it('caps waterfall text fallback at 50 rows and rejects an incomplete series', () => {
    const spec = {
      data: Array.from({ length: 51 }, (_, index) => ({
        name: `Row ${index + 1}`,
        start: index,
        end: index + 1,
      })),
      series: [{ key: 'start' }, { key: 'end' }],
      type: 'waterfall',
      version: 1,
      x: 'name',
    }
    const editor = createEditor({ nodes: [QuoteNode] })
    const render = (config: typeof spec) =>
      editor
        .parseEditorState(
          normalizeLexicalContent(
            state([
              { spec: JSON.stringify(config), type: 'chart', version: 1 },
            ]),
          ),
        )
        .read(() => $getRoot().getTextContent())
    const text = render(spec)
    expect(text.match(/Row \d+: start:/g)).toHaveLength(50)
    expect(text).toContain('Row 50:')
    expect(text).not.toContain('Row 51:')
    expect(text).toContain('Chart data truncated')
    expect(render({ ...spec, series: [{ key: 'start' }] })).toBe(
      'Chart data unavailable',
    )
  })

  it.each(['bar', 'line', 'area', 'pie'])(
    'keeps Core 18.4.2 actual and forecast values distinct for %s charts',
    (type) => {
      const spec = {
        data: [
          { period: 'Week 1', usage: 73, cost: 3 },
          { period: 2, usage: 21, cost: 2 },
          { period: 'Week 3', usage: 10, cost: 1 },
        ],
        forecast: {
          'Week 1': null,
          '2': { usage: 96, cost: '7', unknown: 888 },
          'Week 3': { usage: 0, cost: -2 },
          missing: { usage: 999 },
        },
        format: { unit: '%' },
        series: [{ key: 'usage' }, { key: 'cost' }],
        type,
        version: 1,
        x: 'period',
      }
      const editor = createEditor({ nodes: [QuoteNode] })
      const normalized = editor.parseEditorState(
        normalizeLexicalContent(
          state([{ spec: JSON.stringify(spec), type: 'chart', version: 1 }]),
        ),
      )
      const text = normalized.read(() => $getRoot().getTextContent())
      expect(text).toContain('Week 1: usage: 73%, cost: 3%')
      expect(text).not.toMatch(/888|999|forecast: 7%/)
      if (type === 'pie') {
        expect(text).toContain('2: usage: 21%, cost: 2%')
        expect(text).not.toContain('forecast:')
      } else {
        expect(text).toContain('2: usage: 21% (forecast: 96%), cost: 2%')
        expect(text).toContain(
          'Week 3: usage: 10% (forecast: 0%), cost: 1% (forecast: −2%)',
        )
      }
    },
  )

  it.each([
    [50, 'line', { 'Week 50': { usage: 96 } }, 50],
    [51, 'bar', { 'Week 51': { usage: 96 } }, 51],
    [
      52,
      'area',
      {
        'Week 51': { usage: 96 },
        'Week 52': { cost: 99, usage: 'invalid' },
      },
      51,
    ],
    [51, 'line', { 'Week 51': { usage: 'invalid' } }, null],
    [51, 'pie', { 'Week 51': { usage: 96 } }, null],
  ])(
    'keeps the latest valid forecast within the 50-row display cap (%#)',
    (count, type, forecast, projectedWeek) => {
      const spec = {
        data: Array.from({ length: count }, (_, index) => ({
          period: `Week ${index + 1}`,
          usage: 21,
        })),
        forecast,
        format: { unit: '%' },
        series: [{ key: 'usage' }],
        type,
        version: 1,
        x: 'period',
      }
      const original = state([
        { spec: JSON.stringify(spec), type: 'chart', version: 1 },
      ])
      const editor = createEditor({ nodes: [QuoteNode] })
      const normalized = editor.parseEditorState(
        normalizeLexicalContent(original),
      )
      const text = normalized.read(() => $getRoot().getTextContent())
      expect(text.match(/Week \d+: usage:/g)).toHaveLength(50)
      expect(text).toContain('Week 49: usage: 21%')
      expect(text.includes('Chart data truncated')).toBe(count > 50)
      if (projectedWeek) {
        const forecastRow = `Week ${projectedWeek}: usage: 21% (forecast: 96%)`
        expect(text.indexOf(forecastRow)).toBeGreaterThan(
          text.indexOf('Week 49: usage: 21%'),
        )
        if (projectedWeek > 50) {
          expect(text).not.toContain('Week 50: usage:')
        }
      } else {
        expect(text).toContain('Week 50: usage: 21%')
        expect(text).not.toContain('forecast:')
      }
      expect(text).not.toContain('Week 52: usage:')
    },
  )

  it('preserves rich quote children and attribution with built-in nodes', () => {
    const normalized = normalizeLexicalContent(
      state([
        {
          attribution: 'Mix Space',
          children: [{ children: [], type: 'paragraph', version: 1 }],
          type: 'rich-quote',
          version: 1,
        },
      ]),
    )

    expect(normalized.root.children[0]).toMatchObject({
      children: [
        { type: 'paragraph' },
        {
          children: [{ text: '— Mix Space', type: 'text' }],
          type: 'paragraph',
        },
      ],
      type: 'quote',
    })
  })

  it('keeps chat messages readable when the renderer predates chat nodes', () => {
    const normalized = normalizeLexicalContent(
      state([
        {
          messages: [
            { content: 'Hello', participantId: 'reader' },
            { content: 'Hi', participantId: 'assistant' },
          ],
          participants: [
            { id: 'reader', kind: 'user' },
            { id: 'assistant', kind: 'agent', name: 'Shiro' },
          ],
          type: 'chat',
          version: 1,
        },
      ]),
    )

    expect(normalized.root.children[0]).toMatchObject({
      children: [
        { children: [{ text: 'User: Hello' }] },
        { children: [{ text: 'Shiro: Hi' }] },
      ],
      type: 'quote',
    })
  })

  it('converts stock cards without coercing identifiers to numbers', () => {
    const normalized = normalizeLexicalContent(
      state([
        {
          ema: [5, 20],
          range: { from: '2026-01-01', interval: '1h', to: '2026-01-02' },
          symbol: 'AAPL',
          type: 'stock',
          variant: 'kline',
          version: 1,
        },
      ]),
    )

    expect(normalized.root.children[0]).toMatchObject({
      children: [
        {
          text: 'AAPL · kline · 2026-01-01 – 2026-01-02 · 1h · EMA 5/20',
          type: 'text',
        },
      ],
      type: 'paragraph',
    })
  })
})
