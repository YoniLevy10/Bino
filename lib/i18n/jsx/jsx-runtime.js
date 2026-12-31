import * as runtime from 'react/jsx-runtime'
import { transformProps } from '../jsx-transform'

export const Fragment = runtime.Fragment
export function jsx(type, props, key) {
  return runtime.jsx(type, transformProps(type, props), key)
}
export function jsxs(type, props, key) {
  return runtime.jsxs(type, transformProps(type, props), key)
}
