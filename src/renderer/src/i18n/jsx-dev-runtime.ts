// Mesma coisa no modo de desenvolvimento (npm run dev).
import * as R from 'react/jsx-dev-runtime'
import { translateProps } from './translate'

export type { JSX } from 'react'
export const Fragment = R.Fragment
type Dev = (type: unknown, props: Record<string, unknown>, ...rest: unknown[]) => unknown
const dev = (R as unknown as { jsxDEV: Dev }).jsxDEV
export const jsxDEV: Dev = (type, props, ...rest) => dev(type, translateProps(type, props), ...rest)
