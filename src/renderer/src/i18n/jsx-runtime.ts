// O React cria os elementos por aqui (jsxImportSource em tsconfig.json e electron.vite.config.ts).
import * as R from 'react/jsx-runtime'
import { translateProps } from './translate'

export type { JSX } from 'react'
export const Fragment = R.Fragment
export const jsx: typeof R.jsx = (type, props, key) => R.jsx(type, translateProps(type, props as Record<string, unknown>), key)
export const jsxs: typeof R.jsxs = (type, props, key) => R.jsxs(type, translateProps(type, props as Record<string, unknown>), key)
