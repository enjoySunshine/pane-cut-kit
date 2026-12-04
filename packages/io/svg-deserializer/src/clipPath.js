const { geometries, measurements, booleans } = require('@jscad/modeling')

const { cagLengthX, cagLengthY } = require('./helpers')

/*
 * ClipPath (window) support for the SVG geometry deserializer.
 *
 * The deserializer converts SVG user units into JSCAD coordinates with the
 * same length pipeline used for every shape (helpers.cagLengthX /
 * cagLengthY, constants.pxPmm) and flips the Y axis. Windows described by
 * axis aligned rectangles are intersected using those mapped coordinates, so
 * the cut frame keeps the window's own edges (the clipping result is the
 * overlap of the block and the window, not an epsilon-warped boolean).
 * Arbitrary convex polygons fall back to Sutherland-Hodgman clipping.
 */

// Match the id inside a clip-path reference, e.g. url(#c) / url("#c")
const CLIP_URL_RE = /url\(\s*(?:"|')?#([^"')\s]+)(?:"|')?\s*\)/i

// Resolve the clip-path reference carried by an SVG object to a clipPath id.
const clipReferenceId = (obj) => {
  const reference = obj && obj.clipPath
  if (!reference) {
    return null
  }
  const text = String(reference).trim()
  const match = CLIP_URL_RE.exec(text)
  if (match) {
    return match[1]
  }
  if (text.charAt(0) === '#') {
    return text.slice(1)
  }
  return null
}

// Map an SVG length attribute to a JSCAD X coordinate (same pipeline as the
// rect/circle shape builders).
const lengthX = (value, params) => cagLengthX(
  value == null ? '0' : String(value),
  params.svgUnitsPmm,
  params.svgUnitsX
)

// Map an SVG length attribute to a positive JSCAD Y length.
const lengthY = (value, params) => cagLengthY(
  value == null ? '0' : String(value),
  params.svgUnitsPmm,
  params.svgUnitsY
)

/*
 * Bounds of an axis aligned SVG rect in JSCAD geom2 space (Y points up).
 * SVG coordinates grow downwards, so the SVG interval [y, y + height] maps
 * to the geom interval [-lengthY(y + height), -lengthY(y)].
 */
const svgRectBounds = (obj, params) => {
  if (!obj || obj.type !== 'rect') {
    return null
  }
  const x = lengthX(obj.x, params)
  const y = lengthY(obj.y, params)
  const w = lengthX(obj.width, params)
  const h = lengthY(obj.height, params)
  if (!(w > 0) || !(h > 0) || !Number.isFinite(x) || !Number.isFinite(y)) {
    return null
  }
  return {
    minX: x,
    maxX: x + w,
    minY: 0 - (y + h),
    maxY: 0 - y
  }
}

// Collect the rectangular windows contained in a clipPath definition
// (rectangles directly or inside nested groups).
const collectClipRects = (clipPathObj, params, acc = []) => {
  if (!clipPathObj || !Array.isArray(clipPathObj.objects)) {
    return acc
  }
  for (const child of clipPathObj.objects) {
    if (child.type === 'rect') {
      const bounds = svgRectBounds(child, params)
      if (bounds) {
        acc.push(bounds)
      }
    } else if (child.type === 'group') {
      collectClipRects(child, params, acc)
    }
  }
  return acc
}

// Bounds of a geom2 when it is a single axis aligned rectangle; null otherwise.
const axisAlignedRectBounds = (shape) => {
  if (!geometries.geom2.isA(shape) || !Array.isArray(shape.sides) || shape.sides.length !== 4) {
    return null
  }
  for (const side of shape.sides) {
    const a = side[0]
    const b = side[1]
    const axisAligned = Math.abs(a[0] - b[0]) < 1e-12 || Math.abs(a[1] - b[1]) < 1e-12
    if (!axisAligned) {
      return null
    }
  }
  const box = measurements.measureBoundingBox(shape)
  return {
    minX: box[0][0],
    minY: box[0][1],
    maxX: box[1][0],
    maxY: box[1][1]
  }
}

// Build a closed rectangular geom2 from bounds, counter clockwise in geom space.
const rectGeomFromBounds = (bounds) => geometries.geom2.fromPoints([
  [bounds.minX, bounds.minY],
  [bounds.maxX, bounds.minY],
  [bounds.maxX, bounds.maxY],
  [bounds.minX, bounds.maxY]
])

const signedArea = (polygon) => {
  let area = 0
  for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i]
    const q = polygon[(i + 1) % polygon.length]
    area += p[0] * q[1] - q[0] * p[1]
  }
  return area / 2
}

const ensureCounterClockwise = (polygon) => (signedArea(polygon) < 0 ? polygon.slice().reverse() : polygon)

// Intersection of segment s->e with the infinite line a->b.
const lineIntersection = (s, e, a, b) => {
  const rx = e[0] - s[0]
  const ry = e[1] - s[1]
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const denominator = dx * ry - dy * rx
  if (Math.abs(denominator) < 1e-15) {
    return [e[0], e[1]]
  }
  const t = (dy * (s[0] - a[0]) - dx * (s[1] - a[1])) / denominator
  return [s[0] + t * rx, s[1] + t * ry]
}

// Sutherland-Hodgman clipping of a subject polygon by a convex clip polygon.
const clipPolygonByConvex = (subject, clip) => {
  const clipPolygon = ensureCounterClockwise(clip)
  let output = subject.map((point) => [point[0], point[1]])
  const epsilon = 1e-10

  for (let edge = 0; edge < clipPolygon.length; edge++) {
    const a = clipPolygon[edge]
    const b = clipPolygon[(edge + 1) % clipPolygon.length]
    if (output.length === 0) {
      break
    }
    const input = output
    output = []
    const inside = (point) =>
      (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0]) >= -epsilon

    let previous = input[input.length - 1]
    let previousInside = inside(previous)
    for (const current of input) {
      const currentInside = inside(current)
      if (currentInside) {
        if (!previousInside) {
          output.push(lineIntersection(previous, current, a, b))
        }
        output.push([current[0], current[1]])
      } else if (previousInside) {
        output.push(lineIntersection(previous, current, a, b))
      }
      previous = current
      previousInside = currentInside
    }
  }

  // drop repeated consecutive vertices produced at clip corners
  const cleaned = []
  for (const point of output) {
    const last = cleaned[cleaned.length - 1]
    if (!last || Math.abs(last[0] - point[0]) > 1e-12 || Math.abs(last[1] - point[1]) > 1e-12) {
      cleaned.push(point)
    }
  }
  if (cleaned.length > 1) {
    const first = cleaned[0]
    const last = cleaned[cleaned.length - 1]
    if (Math.abs(first[0] - last[0]) <= 1e-12 && Math.abs(first[1] - last[1]) <= 1e-12) {
      cleaned.pop()
    }
  }
  return cleaned
}

// Bounds polygon as ordered points (counter clockwise in geom space).
const boundsToPolygon = (bounds) => [
  [bounds.minX, bounds.minY],
  [bounds.maxX, bounds.minY],
  [bounds.maxX, bounds.maxY],
  [bounds.minX, bounds.maxY]
]

// toOutlines() appends the first point again to close the outline; drop it.
const outlineToPolygon = (outline) => {
  if (!outline || outline.length < 2) {
    return []
  }
  const poly = outline.map((point) => [point[0], point[1]])
  const first = poly[0]
  const last = poly[poly.length - 1]
  if (Math.abs(first[0] - last[0]) <= 1e-12 && Math.abs(first[1] - last[1]) <= 1e-12) {
    poly.pop()
  }
  return poly
}

/*
 * Cut the given geometry with the window defined by a clipPath object.
 * Nested clip-path references are applied one after another by the caller,
 * so group windows and element windows compose as an intersection chain.
 * @param {geom2} shape - geometry of the referencing element/group
 * @param {object} clipPathObj - parsed clipPath definition
 * @param {object} params - unit mapping parameters from objectify
 * @param {Function} [mapClipContent] - maps clipPath child objects to geometries
 * @returns {geom2} the clipped geometry (or the original when no clip applies)
 */
const clipGeometry = (shape, clipPathObj, params, mapClipContent) => {
  if (!clipPathObj) {
    return shape
  }
  // the geometry output can also contain path2 shapes; clipping operates on
  // the equivalent geom2 outline
  let geometry = shape
  if (geometries.path2 && geometries.path2.isA(geometry)) {
    geometry = geometries.geom2.fromPoints(geometries.path2.toPoints(geometry))
  }
  if (!geometries.geom2.isA(geometry)) {
    return shape
  }

  const clipRects = collectClipRects(clipPathObj, params)
  const subjectRect = axisAlignedRectBounds(geometry)

  // Fast, exact path: both the block and the window are axis aligned rects.
  // The overlap bounds are taken from the mapped SVG attributes, preserving
  // the window edges bit-for-bit.
  if (subjectRect && clipRects.length === 1) {
    const windowRect = clipRects[0]
    const overlap = {
      minX: Math.max(subjectRect.minX, windowRect.minX),
      minY: Math.max(subjectRect.minY, windowRect.minY),
      maxX: Math.min(subjectRect.maxX, windowRect.maxX),
      maxY: Math.min(subjectRect.maxY, windowRect.maxY)
    }
    if (overlap.maxX <= overlap.minX || overlap.maxY <= overlap.minY) {
      return geometries.geom2.create()
    }
    return rectGeomFromBounds(overlap)
  }

  // General fallback for arbitrary window shapes (circles, paths, ...).
  const subjectOutlines = geometries.geom2.toOutlines(geometry)
  const subjectOutline = outlineToPolygon(
    subjectOutlines.length > 0 ? subjectOutlines[0] : geometries.geom2.toPoints(geometry)
  )

  // A single rectangular window but a non-rectangular block (e.g. circle).
  if (clipRects.length === 1) {
    const clipped = clipPolygonByConvex(subjectOutline, boundsToPolygon(clipRects[0]))
    return clipped.length < 3 ? geometries.geom2.create() : geometries.geom2.fromPoints(clipped)
  }

  // Non-rectangular clip content: map the window children through the same
  // shape pipeline and clip with the polygon clipper / boolean kernel.
  if (typeof mapClipContent === 'function') {
    const clipShapes = mapClipContent(clipPathObj)
      .filter((clipShape) => geometries.geom2.isA(clipShape))
    if (clipShapes.length === 1) {
      const outlines = geometries.geom2.toOutlines(clipShapes[0])
      const clipPolygon = outlineToPolygon(outlines[0])
      if (clipPolygon.length >= 3) {
        const clipped = clipPolygonByConvex(subjectOutline, clipPolygon)
        return clipped.length < 3 ? geometries.geom2.create() : geometries.geom2.fromPoints(clipped)
      }
    } else if (clipShapes.length > 1) {
      // several window pieces form the clip region (their union)
      const clipRegion = booleans.union(...clipShapes)
      return booleans.intersect(geometry, clipRegion)
    }
  }

  // No usable window geometry; behave as if no clip was referenced.
  return shape
}

module.exports = {
  clipReferenceId,
  clipGeometry
}
