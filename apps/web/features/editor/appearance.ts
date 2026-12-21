import type { BoardElement } from '@aryno/types';

export function elementInk({ stroke, fill }: BoardElement, dark: boolean) {
  return dark && stroke === '#232631' && fill === 'transparent' ? '#e3ecf9' : stroke;
}
