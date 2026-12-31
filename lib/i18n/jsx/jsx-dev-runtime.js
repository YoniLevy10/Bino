import * as runtime from 'react/jsx-dev-runtime'
import { transformProps } from '../jsx-transform'

export const Fragment = runtime.Fragment
export function jsxDEV(type, props, key, isStatic, source, self) {
  return runtime.jsxDEV(type, transformProps(type, props), key, isStatic, source, self)
}
