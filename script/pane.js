const Module = require("module")
const path = require("path")

const root = path.resolve(__dirname, "..")
const mapped = {
  "@jscad/modeling": path.join(root, "packages/modeling"),
  "@jscad/array-utils": path.join(root, "packages/utils/array-utils"),
  "@jscad/io-utils": path.join(root, "packages/io/io-utils"),
  saxes: path.join(root, "script/node_modules/saxes")
}
const resolveFilename = Module._resolveFilename
Module._resolveFilename = function (request, parent, isMain, options) {
  if (Object.prototype.hasOwnProperty.call(mapped, request)) {
    return resolveFilename.call(this, mapped[request], parent, isMain, options)
  }
  return resolveFilename.call(this, request, parent, isMain, options)
}

const deserializer = require("../packages/io/svg-deserializer/src/index.js")
const modeling = require("../packages/modeling")

const read = (name, svg) => {
  const loaded = deserializer.deserialize({ output: "geometry", target: "geom2", addMetadata: false }, svg)
  const list = (Array.isArray(loaded) ? loaded : [loaded]).filter(Boolean)
  let area = 0
  let box = [[0, 0, 0], [0, 0, 0]]
  if (list.length) {
    area = 0
    for (const shape of list) area += modeling.measurements.measureArea(shape)
    const boxes = list.map((shape) => modeling.measurements.measureBoundingBox(shape))
    box = [
      [0, 1, 2].map((i) => Math.min(...boxes.map((b) => b[0][i]))),
      [0, 1, 2].map((i) => Math.max(...boxes.map((b) => b[1][i])))
    ]
  }
  console.log(name, area, JSON.stringify(box))
}

read("整块", `<svg><rect x="0" y="0" width="20" height="10"/></svg>`)
read("半裁", `<svg><defs><clipPath id="c"><rect x="0" y="0" width="10" height="10"/></clipPath></defs><rect x="0" y="0" width="20" height="10" clip-path="url(#c)"/></svg>`)
read("偏裁", `<svg><defs><clipPath id="c"><rect x="5" y="0" width="10" height="10"/></clipPath></defs><rect x="0" y="0" width="20" height="10" clip-path="url(#c)"/></svg>`)
read("组裁", `<svg><defs><clipPath id="c"><rect x="0" y="0" width="8" height="10"/></clipPath></defs><g clip-path="url(#c)"><rect x="0" y="0" width="20" height="10"/></g></svg>`)
read("套裁", `<svg><defs><clipPath id="wide"><rect x="4" y="0" width="12" height="10"/></clipPath><clipPath id="left"><rect x="0" y="0" width="10" height="10"/></clipPath></defs><g clip-path="url(#wide)"><rect x="0" y="0" width="20" height="10" clip-path="url(#left)"/></g></svg>`)
read("圆点", `<svg><circle cx="4" cy="4" r="3"/></svg>`)
