import resolve from '@rollup/plugin-node-resolve'
import terser from '@rollup/plugin-terser'
import { babel } from '@rollup/plugin-babel'
import { readFileSync } from 'fs'

const pkg = JSON.parse(readFileSync(new URL('package.json', import.meta.url)))
const packageName = pkg.name.split('/').pop()
const repositoryUrl = pkg.homepage.replace(/#readme$/, '')

function globalName (name) {
  const parts = name.split('-')
  for (let i = 2; i < parts.length; i++) {
    parts[i] = parts[i][0].toUpperCase() + parts[i].slice(1)
  }
  return parts.join('')
}

const config_umd_full = {
  input: 'index.mjs',
  output: [
    {
      file: `dist/${packageName}.js`,
      format: 'umd',
      name: globalName(packageName),
      plugins: [
        // Here terser is used only to force ascii output
        terser({
          mangle: false,
          compress: false,
          format: { comments: 'all', beautify: true, ascii_only: true, indent_level: 2 }
        })
      ]
    },
    {
      file: `dist/${packageName}.min.js`,
      format: 'umd',
      name: globalName(packageName),
      plugins: [
        terser({
          format: { ascii_only: true }
        })
      ]
    }
  ],
  plugins: [
    resolve(),
    babel({ babelHelpers: 'bundled' }),
    {
      banner () {
        return `/*! ${pkg.name} ${pkg.version} ${repositoryUrl} @license ${pkg.license} */`
      }
    }
  ]
}

const config_cjs_no_deps = {
  input: 'index.mjs',
  output: {
    file: 'dist/index.cjs.js',
    format: 'cjs'
  },
  external: Object.keys(pkg.dependencies || {}),
  plugins: [
    resolve(),
    babel({ babelHelpers: 'bundled' })
  ]
}

let config = [
  config_umd_full,
  config_cjs_no_deps
]

if (process.env.CJS_ONLY) config = [config_cjs_no_deps]

export default config
