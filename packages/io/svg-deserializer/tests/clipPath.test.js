const test = require('ava')

const deserializer = require('../src/index.js')
const { measurements } = require('@jscad/modeling')

// The six cutting drafts from script/pane.js. The default pxPmm conversion
// maps one SVG unit to 0.2822222 JSCAD units and flips the Y axis.
const drafts = {
  full: '<svg><rect x="0" y="0" width="20" height="10"/></svg>',
  half: '<svg><defs><clipPath id="c"><rect x="0" y="0" width="10" height="10"/></clipPath></defs><rect x="0" y="0" width="20" height="10" clip-path="url(#c)"/></svg>',
  offset: '<svg><defs><clipPath id="c"><rect x="5" y="0" width="10" height="10"/></clipPath></defs><rect x="0" y="0" width="20" height="10" clip-path="url(#c)"/></svg>',
  group: '<svg><defs><clipPath id="c"><rect x="0" y="0" width="8" height="10"/></clipPath></defs><g clip-path="url(#c)"><rect x="0" y="0" width="20" height="10"/></g></svg>',
  nested: '<svg><defs><clipPath id="wide"><rect x="4" y="0" width="12" height="10"/></clipPath><clipPath id="left"><rect x="0" y="0" width="10" height="10"/></clipPath></defs><g clip-path="url(#wide)"><rect x="0" y="0" width="20" height="10" clip-path="url(#left)"/></g></svg>',
  dot: '<svg><circle cx="4" cy="4" r="3"/></svg>'
}

const measureDraft = (source) => {
  const loaded = deserializer.deserialize({ output: 'geometry', target: 'geom2', addMetadata: false }, source)
  const list = Array.isArray(loaded) ? loaded : [loaded]
  const shape = list[0]
  return {
    count: list.length,
    area: measurements.measureArea(shape),
    boxJson: JSON.stringify(measurements.measureBoundingBox(shape))
  }
}

test('clipPath : unclipped block keeps full area and frame', (t) => {
  const result = measureDraft(drafts.full)
  t.is(result.count, 1)
  t.is(result.area, 15.929874034567995)
  t.is(result.boxJson, '[[0,-2.8222219999999996,0],[5.644443999999999,0,0]]')
})

test('clipPath : left half window cuts the block to the left half', (t) => {
  const result = measureDraft(drafts.half)
  t.is(result.count, 1) // the clip definition is not printed as a shape
  t.is(result.area, 7.964937017283997)
  t.is(result.boxJson, '[[0,-2.8222219999999996,0],[2.8222219999999996,0,0]]')
})

test('clipPath : offset window keeps its own left edge at 5', (t) => {
  const result = measureDraft(drafts.offset)
  t.is(result.count, 1)
  t.is(result.area, 7.964937017283997)
  t.is(result.boxJson, '[[1.4111109999999998,-2.8222219999999996,0],[4.233332999999999,0,0]]')
})

test('clipPath : group window lands on the child block', (t) => {
  const result = measureDraft(drafts.group)
  t.is(result.count, 1)
  t.is(result.area, 6.371949613827199)
  t.is(result.boxJson, '[[0,-2.8222219999999996,0],[2.2577776,0,0]]')
})

test('clipPath : group and element windows compose as their overlap', (t) => {
  const result = measureDraft(drafts.nested)
  t.is(result.count, 1)
  t.is(result.area, 4.778962210370398)
  t.is(result.boxJson, '[[1.1288888,-2.8222219999999996,0],[2.8222219999999996,0,0]]')
  // the overlap is narrower than either window alone
  t.true(result.area < 7.964937017283997) // left window (width 10)
  t.true(result.area < 9.557924420740797) // wide group window (width 12)
})

test('clipPath : footer dot has no window and stays unchanged', (t) => {
  const result = measureDraft(drafts.dot)
  t.is(result.count, 1)
  t.is(result.area, 2.237590263657766)
  t.is(result.boxJson, '[[0.2822222,-1.9755553999999997,0],[1.9755553999999997,-0.2822222,0]]')
})

test('clipPath : repeated documents with reused ids stay isolated', (t) => {
  measureDraft(drafts.half)
  const first = measureDraft(drafts.offset)
  const second = measureDraft(drafts.half)
  t.is(first.boxJson, '[[1.4111109999999998,-2.8222219999999996,0],[4.233332999999999,0,0]]')
  t.is(second.boxJson, '[[0,-2.8222219999999996,0],[2.8222219999999996,0,0]]')
})
