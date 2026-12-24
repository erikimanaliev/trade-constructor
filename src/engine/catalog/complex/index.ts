import type { Indicator } from '../types';
import { eci, eciYears, pci, space } from './complexity';
import { cms } from './cms';
import { corridorIndicator } from './corridor';
import { dependence } from './dependence';
import { iit } from './iit';
import { productMap } from './mapping';
import { marginsIndicator, theilParts } from './margins';
import { network } from './network';
import { expy, expyYears, prody } from './prody';

/** Показатели со своими алгоритмами: их нельзя записать одной формулой листа. */
export const COMPLEX_INDICATORS: Indicator[] = [eci, eciYears, pci, space, expy, expyYears, prody, marginsIndicator, theilParts, corridorIndicator, iit, cms, dependence, network, productMap];
